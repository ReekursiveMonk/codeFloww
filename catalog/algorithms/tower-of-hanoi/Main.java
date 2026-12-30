public class Main {
    static void hanoi(int n, char source, char target, char spare) {
        if (n == 0) {
            return;
        }
        hanoi(n - 1, source, spare, target);
        System.out.println(source + " -> " + target);
        hanoi(n - 1, spare, target, source);
    }

    public static void main(String[] args) {
        hanoi(2, 'A', 'C', 'B');
    }
}
