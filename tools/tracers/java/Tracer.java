import com.sun.jdi.*;
import com.sun.jdi.connect.*;
import com.sun.jdi.event.*;
import com.sun.jdi.request.*;

import java.io.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.util.*;

/**
 * Records one Java program as a CodeFlow trace (shared/trace.ts).
 *
 * Runs INSIDE the Java sandbox container, started by lang_runner.py, after the
 * program has been compiled with `javac -g`. The program runs in a second JVM
 * with the debugger agent connected to this one over the loopback interface.
 *
 *  - Every line location of the program's own classes has a breakpoint, so
 *    each line it runs is a step, including each pass of a loop on one line.
 *    JDK classes have none, so their internals are never shown, while program
 *    code they call back into (a comparator, a lambda) still is.
 *  - Values are read with JDI field and array access only. No method of the
 *    program, and no toString, equals or hashCode of any object, is invoked.
 *    Strings, boxed numbers and the common collections are read from their
 *    fields; anything else is named by its class.
 *  - Variables appear once the compiler's variable table says they are in
 *    scope, which is after their first assignment, never before.
 *
 * Usage: java Tracer <classpath> <mainClass> <workdir> <maxSteps> <maxOutput>
 *                    <seconds> <heapMb> <userClass,...> <declarations file> <source file>
 * Prints one JSON object: { runtime, reason, steps, error, stderr }.
 */
public class Tracer {
    static final int MAX_ITEMS = 100, MAX_DEPTH = 6, MAX_TEXT = 200;
    static final String[] EXCLUDED = {"java.*", "javax.*", "jdk.*", "sun.*", "com.sun.*", "CodeflowLauncher"};

    final Set<String> userClasses = new HashSet<>();
    final Map<String, List<Integer>> declarations = new HashMap<>();
    final List<String> steps = new ArrayList<>();
    List<String> sourceLines = List.of();
    final Path stdoutPath, stderrPath;
    final int maxSteps, maxOutput;
    final long deadline;

    VirtualMachine vm;
    Process process;
    ThreadReference main;

    // Frame identity: one entry per program frame, outermost first.
    final List<long[]> frameStack = new ArrayList<>(); // {id, methodKey hash, returned}
    final List<Method> frameMethods = new ArrayList<>();
    long frameCounter = 0;
    final Map<Long, Integer> lastLine = new HashMap<>();
    final Map<Long, Integer> heapIds = new HashMap<>();
    String output = "";

    Tracer(String workdir, int maxSteps, int maxOutput, int seconds) {
        this.stdoutPath = Paths.get(workdir, "stdout.txt");
        this.stderrPath = Paths.get(workdir, "stderr.txt");
        this.maxSteps = maxSteps;
        this.maxOutput = maxOutput;
        this.deadline = System.currentTimeMillis() + seconds * 1000L;
    }

    public static void main(String[] a) throws Exception {
        Tracer t = new Tracer(a[2], Integer.parseInt(a[3]), Integer.parseInt(a[4]), Integer.parseInt(a[5]));
        for (String c : a[7].split(",")) if (!c.isEmpty()) t.userClasses.add(c);
        t.sourceLines = Files.readAllLines(Paths.get(a[9]), StandardCharsets.UTF_8);
        for (String line : Files.readAllLines(Paths.get(a[8]))) {
            String[] parts = line.trim().split(" ");
            if (parts.length == 2) t.declarations.computeIfAbsent(parts[0], k -> new ArrayList<>()).add(Integer.parseInt(parts[1]));
        }
        String result;
        try {
            result = t.run(a[0], a[1], a[2], Integer.parseInt(a[6]));
        } catch (OutputLimit e) {
            result = t.stop("output", null);
        } catch (VMDisconnectedException e) {
            result = t.end();
        } catch (Throwable e) {
            result = t.finish("runner", "{\"type\":\"TracerError\",\"message\":" + q(e.getClass().getSimpleName()) + ",\"line\":null}");
        }
        System.out.write(result.getBytes(StandardCharsets.UTF_8));
        System.out.flush();
        System.exit(0);
    }

    // ------------------------------------------------------------- launch

    String run(String classpath, String mainClass, String workdir, int heapMb) throws Exception {
        ListeningConnector listen = null;
        for (ListeningConnector c : Bootstrap.virtualMachineManager().listeningConnectors())
            if (c.transport().name().equals("dt_socket")) listen = c;
        Map<String, Connector.Argument> args = listen.defaultArguments();
        args.get("localAddress").setValue("127.0.0.1");
        args.get("port").setValue("0");
        args.get("timeout").setValue("15000");
        String address = listen.startListening(args);
        String port = address.substring(address.lastIndexOf(':') + 1);

        String java = Paths.get(System.getProperty("java.home"), "bin", "java").toString();
        List<String> command = new ArrayList<>(List.of(java,
            "-agentlib:jdwp=transport=dt_socket,server=n,suspend=y,address=127.0.0.1:" + port,
            "-Xmx" + heapMb + "m", "-Xss1m", "-XX:+UseSerialGC", "-XX:TieredStopAtLevel=1",
            "-XX:CICompilerCount=1", "-XX:ReservedCodeCacheSize=32m", "-XX:MaxMetaspaceSize=96m",
            "-XX:CompressedClassSpaceSize=64m", "-Xshare:auto", "-XX:-UsePerfData",
            "-Djava.awt.headless=true", "-cp", classpath, "CodeflowLauncher", mainClass));
        ProcessBuilder pb = new ProcessBuilder(command)
            .directory(new File(workdir))
            .redirectInput(Paths.get(workdir, "stdin.txt").toFile())
            .redirectOutput(stdoutPath.toFile())
            .redirectError(stderrPath.toFile());
        pb.environment().clear();
        process = pb.start();
        vm = listen.accept(args);
        listen.stopListening(args);

        EventRequestManager erm = vm.eventRequestManager();
        for (String c : userClasses) {
            ClassPrepareRequest prepare = erm.createClassPrepareRequest();
            prepare.addClassFilter(c);
            prepare.setSuspendPolicy(EventRequest.SUSPEND_ALL);
            prepare.enable();
        }

        EventQueue queue = vm.eventQueue();
        List<ReferenceType> prepared = new ArrayList<>();
        boolean started = false;
        while (true) {
            long left = deadline - System.currentTimeMillis();
            if (left <= 0) return stop("time", null);
            EventSet set = queue.remove(Math.min(left, 200));
            if (set == null) continue;
            boolean dead = false;
            for (Event e : set) {
                if (e instanceof VMDeathEvent || e instanceof VMDisconnectEvent) { dead = true; break; }
                if (e instanceof ClassPrepareEvent cpe) {
                    ReferenceType type = cpe.referenceType();
                    if (started) lineBreakpoints(erm, type);
                    else prepared.add(type);
                    if (!started && type.name().equals(mainClass)) {
                        Method entry = null;
                        for (Method m : type.methodsByName("main"))
                            if (m.isStatic() && m.signature().equals("([Ljava/lang/String;)V")) entry = m;
                        if (entry == null) return finish("runner", errorJson("NoMain", "No public static void main(String[] args) was found.", null));
                        erm.createBreakpointRequest(entry.location()).enable();
                    }
                    continue;
                }
                if (e instanceof BreakpointEvent be && !started) {
                    started = true;
                    main = be.thread();
                    erm.deleteEventRequests(erm.breakpointRequests());
                    for (ReferenceType type : prepared) lineBreakpoints(erm, type);
                    MethodEntryRequest entry = erm.createMethodEntryRequest();
                    MethodExitRequest exit = erm.createMethodExitRequest();
                    for (String x : EXCLUDED) { entry.addClassExclusionFilter(x); exit.addClassExclusionFilter(x); }
                    ExceptionRequest thrown = erm.createExceptionRequest(null, false, true);
                    entry.addThreadFilter(main);
                    exit.addThreadFilter(main);
                    thrown.addThreadFilter(main);
                    for (EventRequest r : List.of(entry, exit, thrown)) {
                        r.setSuspendPolicy(EventRequest.SUSPEND_EVENT_THREAD);
                        r.enable();
                    }
                    String why = onLine(be.location());
                    if (why != null) return stop(why, null);
                    continue;
                }
                if (!started) continue;
                String why = null;
                if (e instanceof MethodEntryEvent me) why = onEntry(me.method());
                else if (e instanceof BreakpointEvent be) why = onLine(be.location());
                else if (e instanceof MethodExitEvent mx) why = onExit(mx.method(), mx.location(), mx.returnValue());
                else if (e instanceof ExceptionEvent ex) return onException(ex);
                if (why != null) return stop(why, null);
            }
            if (dead) break;
            set.resume();
        }
        return end();
    }

    /**
     * A breakpoint on every line location of one of the program's classes.
     * Running between them (rather than JDI line stepping, which never stops
     * twice on one line) shows each pass of a loop written on one line.
     */
    void lineBreakpoints(EventRequestManager erm, ReferenceType type) {
        try {
            for (Location l : type.allLineLocations()) {
                BreakpointRequest bp = erm.createBreakpointRequest(l);
                bp.addThreadFilter(main);
                bp.setSuspendPolicy(EventRequest.SUSPEND_EVENT_THREAD);
                bp.enable();
            }
        } catch (AbsentInformationException ignored) { /* compiled without -g */ }
    }

    // ------------------------------------------------------------ events

    boolean isUser(Location l) { return userClasses.contains(l.declaringType().name()); }

    /** The program's frames, outermost first. */
    List<StackFrame> userFrames() throws IncompatibleThreadStateException {
        List<StackFrame> all = main.frames();
        List<StackFrame> out = new ArrayList<>();
        for (int i = all.size() - 1; i >= 0; i--) if (isUser(all.get(i).location())) out.add(all.get(i));
        return out;
    }

    /** Matches frames to the last event by method; a returned frame never matches again. */
    void syncFrames(List<StackFrame> frames) {
        int keep = 0;
        while (keep < frameStack.size() && keep < frames.size()
               && frameMethods.get(keep).equals(frames.get(keep).location().method())
               && frameStack.get(keep)[2] == 0) keep++;
        while (frameStack.size() > keep) { frameStack.remove(frameStack.size() - 1); frameMethods.remove(frameMethods.size() - 1); }
        for (int i = keep; i < frames.size(); i++) {
            frameStack.add(new long[]{++frameCounter, 0, 0});
            frameMethods.add(frames.get(i).location().method());
        }
    }

    String onEntry(Method m) throws Exception {
        if (!userClasses.contains(m.declaringType().name()) || m.isStaticInitializer()) return null;
        List<StackFrame> frames = userFrames();
        if (frames.isEmpty()) return null;
        int before = frameStack.size();
        syncFrames(frames);
        if (frameStack.size() == 1 && before == 0) return null; // main itself
        int line = declarationLine(m);
        return push(snapshot(frames, "call", line, null, null));
    }

    String onLine(Location loc) throws Exception {
        if (!isUser(loc) || loc.lineNumber() < 1) return null;
        List<StackFrame> frames = userFrames();
        if (frames.isEmpty()) return null;
        syncFrames(frames);
        // Returning from a call lands back on the line that made it; that line
        // is already shown, as the Python recorder shows it once.
        // A closing brace runs nothing the reader wrote (javac puts a method's
        // implicit return there); the Python recorder has no such step either.
        int n = loc.lineNumber();
        if (n <= sourceLines.size() && sourceLines.get(n - 1).trim().startsWith("}")) return null;
        // A line can have several locations. They are one step until one
        // repeats: then the line is running again (a loop on one line).
        long id = frameStack.get(frameStack.size() - 1)[0];
        Set<Long> seen = visited.get(id);
        if (Objects.equals(lastLine.get(id), loc.lineNumber()) && seen != null && !seen.contains(loc.codeIndex())) {
            seen.add(loc.codeIndex());
            return null;
        }
        lastLine.put(id, loc.lineNumber());
        visited.put(id, new HashSet<>(Set.of(loc.codeIndex())));
        return push(snapshot(frames, "line", -1, null, null));
    }

    String onExit(Method m, Location loc, Value returned) throws Exception {
        if (!userClasses.contains(m.declaringType().name()) || m.isStaticInitializer()) return null;
        List<StackFrame> frames = userFrames();
        if (frames.isEmpty()) return null;
        syncFrames(frames);
        if (frameStack.size() == 1) { // main is finishing
            frameStack.get(0)[2] = 1;
            endFrames = frames;
            endSnapshot = snapshot(frames, "end", lastLineOrHere(loc), null, null);
            return null;
        }
        Integer last = lastLine.get(frameStack.get(frameStack.size() - 1)[0]);
        int line = loc.lineNumber() > 0 ? loc.lineNumber() : (last == null ? 1 : last);
        String value = m.returnTypeName().equals("void")
            ? "{\"k\":\"prim\",\"t\":\"NoneType\",\"v\":\"void\",\"label\":\"void\"}" : null;
        String step = snapshot(frames, "return", line, returned, value);
        frameStack.get(frameStack.size() - 1)[2] = 1;
        return push(step);
    }

    final Map<Long, Set<Long>> visited = new HashMap<>(); // frame id -> code indexes in this run of its line
    List<StackFrame> endFrames;
    String endSnapshot;

    int lastLineOrHere(Location loc) {
        Integer last = lastLine.get(frameStack.get(frameStack.size() - 1)[0]);
        return last != null ? last : Math.max(1, loc.lineNumber());
    }

    String onException(ExceptionEvent ex) throws Exception {
        ObjectReference thrown = ex.exception();
        String type = thrown.referenceType().name();
        type = type.substring(type.lastIndexOf('.') + 1).replace('$', '.');
        String message = "";
        Field detail = findField(thrown.referenceType(), "detailMessage");
        if (detail != null && thrown.getValue(detail) instanceof StringReference s) message = clip(s.value());
        List<StackFrame> frames = userFrames();
        if (frames.isEmpty()) return finish("error", errorJson(type, message, null));
        syncFrames(frames);
        String step = snapshot(frames, "exception", -1, null, null);
        step = step.substring(0, step.length() - 1) + ",\"error\":{\"type\":" + q(type) + ",\"message\":" + q(message) + "}}";
        steps.add(step);
        int line = frames.get(frames.size() - 1).location().lineNumber();
        String reason = type.equals("OutOfMemoryError") ? "memory" : "error";
        return stop(reason, errorJson(type, message, line));
    }

    static String errorJson(String type, String message, Integer line) {
        return "{\"type\":" + q(type) + ",\"message\":" + q(message) + ",\"line\":" + (line == null ? "null" : line) + "}";
    }

    int declarationLine(Method m) {
        int first = -1;
        try {
            List<Location> lines = m.allLineLocations();
            for (Location l : lines) if (first < 0 || l.lineNumber() < first) first = l.lineNumber();
        } catch (AbsentInformationException e) { /* compiled without -g */ }
        String name = m.isConstructor() ? simpleName(m.declaringType().name()) : m.name();
        List<Integer> candidates = declarations.getOrDefault(name, List.of());
        int best = -1;
        for (int c : candidates) if (c <= first && c > best) best = c;
        if (best > 0) return best;
        return first > 0 ? first : 1;
    }

    static String simpleName(String name) {
        String s = name.substring(name.lastIndexOf('.') + 1);
        return s.substring(s.lastIndexOf('$') + 1);
    }

    String push(String step) {
        steps.add(step);
        return steps.size() >= maxSteps ? "steps" : null;
    }

    // ----------------------------------------------------------- snapshots

    String readOutput() {
        try {
            byte[] bytes = Files.readAllBytes(stdoutPath);
            if (bytes.length > maxOutput) return null;
            return new String(bytes, StandardCharsets.UTF_8);
        } catch (IOException e) { return output; }
    }

    String snapshot(List<StackFrame> frames, String event, int topLine, Value returned, String returnJson) throws Exception {
        String out = readOutput();
        if (out == null) throw new OutputLimit();
        output = out;
        Map<Integer, String> heap = new TreeMap<>();
        StringBuilder fs = new StringBuilder("[");
        int line = -1;
        for (int i = 0; i < frames.size(); i++) {
            StackFrame f = frames.get(i);
            Location loc = f.location();
            int frameLine = (i == frames.size() - 1 && topLine > 0) ? topLine : Math.max(1, loc.lineNumber());
            if (i == frames.size() - 1) line = frameLine;
            if (i > 0) fs.append(',');
            fs.append("{\"id\":").append(frameStack.get(i)[0])
              .append(",\"name\":").append(q(frameName(loc.method())))
              .append(",\"line\":").append(frameLine)
              .append(",\"locals\":").append(locals(f, event.equals("call") && i == frames.size() - 1, heap)).append('}');
        }
        fs.append(']');
        StringBuilder sb = new StringBuilder("{\"event\":").append(q(event))
            .append(",\"line\":").append(line).append(",\"frames\":").append(fs)
            .append(",\"heap\":{");
        String returnValue = null;
        if (event.equals("return")) returnValue = returnJson != null ? returnJson : value(returned, heap, 0);
        boolean first = true;
        for (Map.Entry<Integer, String> e : heap.entrySet()) {
            if (!first) sb.append(',');
            first = false;
            sb.append('"').append(e.getKey()).append("\":").append(e.getValue());
        }
        sb.append("},\"stdout\":").append(q(output));
        if (returnValue != null) sb.append(",\"returnValue\":").append(returnValue);
        return sb.append('}').toString();
    }

    String frameName(Method m) {
        if (m.isConstructor()) return simpleName(m.declaringType().name());
        String n = m.name();
        if (n.startsWith("lambda$")) return "lambda";
        return n;
    }

    String locals(StackFrame f, boolean argumentsOnly, Map<Integer, String> heap) throws Exception {
        StringBuilder sb = new StringBuilder("[");
        boolean first = true;
        ObjectReference self = f.thisObject();
        if (self != null) {
            sb.append("{\"name\":\"this\",\"value\":").append(value(self, heap, 0)).append('}');
            first = false;
        }
        List<LocalVariable> vars;
        try {
            vars = argumentsOnly ? f.location().method().arguments() : f.visibleVariables();
        } catch (AbsentInformationException e) { vars = List.of(); }
        Map<LocalVariable, Value> values = f.getValues(vars);
        for (LocalVariable v : vars) {
            if (!first) sb.append(',');
            first = false;
            sb.append("{\"name\":").append(q(v.name())).append(",\"value\":").append(value(values.get(v), heap, 0)).append('}');
        }
        return sb.append(']').toString();
    }

    int idOf(ObjectReference o) {
        return heapIds.computeIfAbsent(o.uniqueID(), k -> heapIds.size() + 1);
    }

    static String prim(String t, String v, String label) {
        return "{\"k\":\"prim\",\"t\":\"" + t + "\",\"v\":" + q(v) + ",\"label\":" + q(label) + "}";
    }

    static String other(String t, String v) {
        return "{\"k\":\"other\",\"t\":" + q(t) + ",\"v\":" + q(clip(v)) + "}";
    }

    static String quoteJava(String s) {
        StringBuilder sb = new StringBuilder("\"");
        for (char c : s.toCharArray()) {
            switch (c) {
                case '"' -> sb.append("\\\"");
                case '\\' -> sb.append("\\\\");
                case '\n' -> sb.append("\\n");
                case '\t' -> sb.append("\\t");
                case '\r' -> sb.append("\\r");
                default -> sb.append(c);
            }
        }
        return clip(sb.append('"').toString());
    }

    String value(Value v, Map<Integer, String> heap, int depth) {
        if (v == null) return prim("NoneType", "null", "null");
        if (v instanceof BooleanValue b) return prim("bool", String.valueOf(b.value()), "boolean");
        if (v instanceof CharValue c) return prim("str", "'" + c.value() + "'", "char");
        if (v instanceof IntegerValue i) return prim("int", String.valueOf(i.value()), "int");
        if (v instanceof LongValue l) return prim("int", String.valueOf(l.value()), "long");
        if (v instanceof ShortValue s) return prim("int", String.valueOf(s.value()), "short");
        if (v instanceof ByteValue b) return prim("int", String.valueOf(b.value()), "byte");
        if (v instanceof DoubleValue d) return prim("float", String.valueOf(d.value()), "double");
        if (v instanceof FloatValue f) return prim("float", String.valueOf(f.value()), "float");
        if (v instanceof StringReference s) return prim("str", quoteJava(s.value()), "String");
        if (!(v instanceof ObjectReference o)) return other(v.type().name(), v.toString());

        String type = o.referenceType().name();
        String boxed = boxed(o, type);
        if (boxed != null) return boxed;
        if (depth >= MAX_DEPTH) return other(simpleName(type), simpleName(type) + " (not expanded)");

        int id = idOf(o);
        String ref = "{\"k\":\"ref\",\"id\":" + id + "}";
        if (heap.containsKey(id)) return ref;
        heap.put(id, "null"); // reserved, so a cycle comes back as a reference
        String body = object(o, type, heap, depth);
        if (body == null) { heap.remove(id); return other(simpleName(type), simpleName(type)); }
        heap.put(id, body);
        return ref;
    }

    String boxed(ObjectReference o, String type) {
        String label = switch (type) {
            case "java.lang.Integer" -> "Integer"; case "java.lang.Long" -> "Long";
            case "java.lang.Short" -> "Short"; case "java.lang.Byte" -> "Byte";
            case "java.lang.Double" -> "Double"; case "java.lang.Float" -> "Float";
            case "java.lang.Boolean" -> "Boolean"; case "java.lang.Character" -> "Character";
            default -> null;
        };
        if (label == null) return null;
        Field f = findField(o.referenceType(), "value");
        Value inner = f == null ? null : o.getValue(f);
        String json = value(inner, null, 0);
        return json.replaceFirst("\"label\":\"[^\"]*\"", "\"label\":\"" + label + "\"");
    }

    static Field findField(ReferenceType t, String name) {
        Field f = t.fieldByName(name);
        if (f != null) return f;
        if (t instanceof ClassType c && c.superclass() != null) return findField(c.superclass(), name);
        return null;
    }

    Value get(ObjectReference o, String name) {
        Field f = findField(o.referenceType(), name);
        return f == null ? null : o.getValue(f);
    }

    static int intOf(Value v) { return v instanceof IntegerValue i ? i.value() : 0; }

    String list(List<String> items, boolean truncated, String label, String kind) {
        return "{\"type\":\"" + kind + "\",\"items\":[" + String.join(",", items) + "]"
            + (truncated ? ",\"truncated\":true" : "") + ",\"label\":" + q(label) + "}";
    }

    String object(ObjectReference o, String type, Map<Integer, String> heap, int depth) {
        String label = simpleName(type);
        if (o instanceof ArrayReference a) {
            int n = a.length();
            List<String> items = new ArrayList<>();
            List<Value> values = n == 0 ? List.of() : a.getValues(0, Math.min(n, MAX_ITEMS));
            for (Value x : values) items.add(value(x, heap, depth + 1));
            String l = o.referenceType().name();
            return list(items, n > MAX_ITEMS, l.substring(l.lastIndexOf('.') + 1), "list");
        }
        switch (type) {
            case "java.util.ArrayList", "java.util.Vector", "java.util.Stack" -> {
                Value data = get(o, "elementData");
                int size = intOf(get(o, type.equals("java.util.ArrayList") ? "size" : "elementCount"));
                List<String> items = new ArrayList<>();
                if (data instanceof ArrayReference arr)
                    for (int i = 0; i < Math.min(size, MAX_ITEMS); i++) items.add(value(arr.getValue(i), heap, depth + 1));
                return list(items, size > MAX_ITEMS, label, "list");
            }
            case "java.util.ImmutableCollections$ListN", "java.util.Arrays$ArrayList" -> {
                // List.of(...) with three or more items, and Arrays.asList(...).
                List<String> items = new ArrayList<>();
                Value data = get(o, type.endsWith("ListN") ? "elements" : "a");
                int n = data instanceof ArrayReference arr ? arr.length() : 0;
                if (data instanceof ArrayReference arr)
                    for (int i = 0; i < Math.min(n, MAX_ITEMS); i++) items.add(value(arr.getValue(i), heap, depth + 1));
                return list(items, n > MAX_ITEMS, "List", "list");
            }
            case "java.util.ImmutableCollections$List12" -> {
                // List.of(a) or List.of(a, b): two fields; an unused one holds a plain Object marker.
                List<String> items = new ArrayList<>();
                for (String f : new String[]{"e0", "e1"}) {
                    Value v = get(o, f);
                    if (v instanceof ObjectReference r && r.referenceType().name().equals("java.lang.Object")) continue;
                    items.add(value(v, heap, depth + 1));
                }
                return list(items, false, "List", "list");
            }
            case "java.util.LinkedList" -> {
                List<String> items = new ArrayList<>();
                Value node = get(o, "first");
                int size = intOf(get(o, "size"));
                while (node instanceof ObjectReference n && items.size() < MAX_ITEMS) {
                    items.add(value(get(n, "item"), heap, depth + 1));
                    node = get(n, "next");
                }
                return list(items, size > MAX_ITEMS, label, "list");
            }
            case "java.util.ArrayDeque" -> {
                List<String> items = new ArrayList<>();
                if (get(o, "elements") instanceof ArrayReference arr) {
                    int head = intOf(get(o, "head")), tail = intOf(get(o, "tail")), cap = arr.length();
                    for (int i = head; i != tail && items.size() < MAX_ITEMS && cap > 0; i = (i + 1) % cap)
                        items.add(value(arr.getValue(i), heap, depth + 1));
                }
                return list(items, items.size() >= MAX_ITEMS, label, "list");
            }
            case "java.util.PriorityQueue" -> {
                int size = intOf(get(o, "size"));
                List<String> items = new ArrayList<>();
                if (get(o, "queue") instanceof ArrayReference arr)
                    for (int i = 0; i < Math.min(size, MAX_ITEMS); i++) items.add(value(arr.getValue(i), heap, depth + 1));
                return list(items, size > MAX_ITEMS, label, "list");
            }
            case "java.util.HashMap", "java.util.LinkedHashMap", "java.util.TreeMap" -> {
                List<Value[]> pairs = mapEntries(o, type);
                StringBuilder sb = new StringBuilder("{\"type\":\"dict\",\"entries\":[");
                for (int i = 0; i < pairs.size(); i++) {
                    if (i > 0) sb.append(',');
                    sb.append('[').append(value(pairs.get(i)[0], heap, depth + 1)).append(',')
                      .append(value(pairs.get(i)[1], heap, depth + 1)).append(']');
                }
                int size = intOf(get(o, "size"));
                return sb.append(']').append(size > MAX_ITEMS ? ",\"truncated\":true" : "")
                         .append(",\"label\":").append(q(label)).append('}').toString();
            }
            case "java.util.HashSet", "java.util.LinkedHashSet", "java.util.TreeSet" -> {
                Value inner = get(o, type.equals("java.util.TreeSet") ? "m" : "map");
                List<String> items = new ArrayList<>();
                if (inner instanceof ObjectReference m)
                    for (Value[] p : mapEntries(m, m.referenceType().name())) items.add(value(p[0], heap, depth + 1));
                return list(items, items.size() >= MAX_ITEMS, label, "set");
            }
            default -> { }
        }
        if (!userClasses.contains(type)) return null;
        // An instance of a class the program defined: its fields, read directly.
        StringBuilder sb = new StringBuilder("{\"type\":\"object\",\"className\":").append(q(label)).append(",\"fields\":[");
        int count = 0;
        boolean truncated = false;
        Set<String> seen = new HashSet<>();
        for (Field f : o.referenceType().allFields()) {
            if (f.isStatic() || f.isSynthetic() || !seen.add(f.name())) continue;
            if (count >= MAX_ITEMS) { truncated = true; break; }
            if (count++ > 0) sb.append(',');
            sb.append("{\"name\":").append(q(f.name())).append(",\"value\":").append(value(o.getValue(f), heap, depth + 1)).append('}');
        }
        return sb.append(']').append(truncated ? ",\"truncated\":true" : "").append('}').toString();
    }

    List<Value[]> mapEntries(ObjectReference map, String type) {
        List<Value[]> out = new ArrayList<>();
        if (type.equals("java.util.LinkedHashMap")) {
            Value e = get(map, "head");
            while (e instanceof ObjectReference n && out.size() < MAX_ITEMS) {
                out.add(new Value[]{get(n, "key"), get(n, "value")});
                e = get(n, "after");
            }
        } else if (type.equals("java.util.TreeMap")) {
            inOrder(get(map, "root"), out);
        } else if (get(map, "table") instanceof ArrayReference table) {
            for (Value bucket : table.getValues()) {
                Value e = bucket;
                while (e instanceof ObjectReference n && out.size() < MAX_ITEMS) {
                    if (findField(n.referenceType(), "key") == null) break; // a tree bin is not walked
                    out.add(new Value[]{get(n, "key"), get(n, "value")});
                    e = get(n, "next");
                }
                if (out.size() >= MAX_ITEMS) break;
            }
        }
        return out;
    }

    void inOrder(Value node, List<Value[]> out) {
        if (!(node instanceof ObjectReference n) || out.size() >= MAX_ITEMS) return;
        inOrder(get(n, "left"), out);
        if (out.size() < MAX_ITEMS) out.add(new Value[]{get(n, "key"), get(n, "value")});
        inOrder(get(n, "right"), out);
    }

    // ---------------------------------------------------------------- end

    static final class OutputLimit extends RuntimeException {}

    String end() throws Exception {
        String out = readOutput();
        if (out == null) return finish("output", null);
        if (endSnapshot != null) {
            String s = endSnapshot.replaceFirst("\"stdout\":\"(?:[^\"\\\\]|\\\\.)*\"", java.util.regex.Matcher.quoteReplacement("\"stdout\":" + q(out)));
            steps.add(s);
            return finish("completed", null);
        }
        String err = stderrTail();
        if (err.contains("OutOfMemoryError")) return finish("memory", null);
        return finish("crashed", errorJson("ProcessExit", clip(lastLine(err)), null));
    }

    String stop(String reason, String error) {
        try { if (vm != null) vm.exit(1); } catch (Exception ignored) { }
        if (process != null) process.destroyForcibly();
        return finish(reason, error);
    }

    String stderrTail() {
        try {
            String s = new String(Files.readAllBytes(stderrPath), StandardCharsets.UTF_8);
            return s.length() > 2000 ? s.substring(s.length() - 2000) : s;
        } catch (IOException e) { return ""; }
    }

    static String lastLine(String s) {
        String[] lines = s.trim().split("\n");
        return lines.length == 0 ? "" : lines[lines.length - 1];
    }

    String finish(String reason, String error) {
        if (process != null) process.destroyForcibly();
        return "{\"runtime\":" + q("Java " + System.getProperty("java.version")) + ",\"reason\":" + q(reason)
            + ",\"error\":" + (error == null ? "null" : error)
            + ",\"stderr\":" + q(stderrTail()) + ",\"steps\":[" + String.join(",", steps) + "]}";
    }

    static String clip(String s) {
        return s.length() > MAX_TEXT ? s.substring(0, MAX_TEXT - 1) + "…" : s;
    }

    /** A JSON string literal. */
    static String q(String s) {
        StringBuilder sb = new StringBuilder("\"");
        for (char c : s.toCharArray()) {
            switch (c) {
                case '"' -> sb.append("\\\"");
                case '\\' -> sb.append("\\\\");
                case '\n' -> sb.append("\\n");
                case '\r' -> sb.append("\\r");
                case '\t' -> sb.append("\\t");
                default -> {
                    if (c < 0x20) sb.append(String.format("\\u%04x", (int) c));
                    else sb.append(c);
                }
            }
        }
        return sb.append('"').toString();
    }
}
