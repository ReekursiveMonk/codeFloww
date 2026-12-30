#include <iostream>
#include <vector>

int main() {
    std::vector<int> nums = {5, 1, 4, 2, 8};
    for (int i = 0; i < (int)nums.size() - 1; i++) {
        for (int j = 0; j < (int)nums.size() - 1 - i; j++) {
            if (nums[j] > nums[j + 1]) {
                int t = nums[j];
                nums[j] = nums[j + 1];
                nums[j + 1] = t;
            }
        }
    }
    for (int x : nums) {
        std::cout << x << " ";
    }
    std::cout << std::endl;
    return 0;
}
