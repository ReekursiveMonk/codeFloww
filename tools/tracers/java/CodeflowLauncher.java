import java.io.FileDescriptor;
import java.io.FileOutputStream;
import java.io.PrintStream;
import java.lang.invoke.MethodHandle;
import java.lang.invoke.MethodHandles;
import java.lang.invoke.MethodType;
import java.util.Arrays;

/**
 * Starts the program's main class with output that is written immediately.
 *
 * Java buffers System.out until a newline, so a trace would show `print("a")`
 * one or more steps late. Here System.out and System.err write straight to
 * their file descriptors. main is called through a method handle rather than
 * reflection, so an exception the program does not catch reaches the debugger
 * as itself, uncaught, instead of wrapped in InvocationTargetException.
 *
 * The tracer excludes this class, so it never appears in a trace.
 */
public final class CodeflowLauncher {
    public static void main(String[] args) throws Throwable {
        System.setOut(new PrintStream(new FileOutputStream(FileDescriptor.out), true, "UTF-8"));
        System.setErr(new PrintStream(new FileOutputStream(FileDescriptor.err), true, "UTF-8"));
        Class<?> program = Class.forName(args[0], false, CodeflowLauncher.class.getClassLoader());
        MethodHandle main = MethodHandles.publicLookup().findStatic(
            program, "main", MethodType.methodType(void.class, String[].class));
        main.invokeExact(Arrays.copyOfRange(args, 1, args.length));
    }
}
