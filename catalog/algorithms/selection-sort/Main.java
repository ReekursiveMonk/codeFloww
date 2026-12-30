public class Main {
    public static void main(String[] args) {
        int[] nums = {29, 10, 14, 37, 13};
        for (int start = 0; start < nums.length - 1; start++) {
            int smallest = start;
            for (int i = start + 1; i < nums.length; i++) {
                if (nums[i] < nums[smallest]) {
                    smallest = i;
                }
            }
            int t = nums[start];
            nums[start] = nums[smallest];
            nums[smallest] = t;
        }
        System.out.println(java.util.Arrays.toString(nums));
    }
}
