public class Main {
    public static void main(String[] args) {
        int[] weights = {1, 3, 4};
        int[] values = {15, 20, 30};
        int capacity = 4;
        int[][] table = new int[weights.length + 1][capacity + 1];
        for (int i = 1; i <= weights.length; i++) {
            for (int w = 0; w <= capacity; w++) {
                table[i][w] = table[i - 1][w];
                if (weights[i - 1] <= w) {
                    table[i][w] = Math.max(table[i][w], table[i - 1][w - weights[i - 1]] + values[i - 1]);
                }
            }
        }
        System.out.println(table[weights.length][capacity]);
    }
}
