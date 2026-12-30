public class Main {
    public static void main(String[] args) {
        int[] nums = {5, 1, 4, 2, 8};
        for (int i = 0; i < nums.length - 1; i++) {
            for (int j = 0; j < nums.length - 1 - i; j++) {
                if (nums[j] > nums[j + 1]) {
                    int t = nums[j];
                    nums[j] = nums[j + 1];
                    nums[j + 1] = t;
                }
            }
        }
        System.out.println(java.util.Arrays.toString(nums));
    }
}
