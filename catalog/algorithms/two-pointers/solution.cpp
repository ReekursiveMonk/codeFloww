#include <iostream>
#include <vector>

int main() {
    std::vector<int> nums = {1, 3, 4, 6, 8, 11};
    int target = 10;
    int left = 0;
    int right = (int)nums.size() - 1;
    while (left < right) {
        int total = nums[left] + nums[right];
        if (total == target) {
            std::cout << nums[left] << " " << nums[right] << std::endl;
            return 0;
        }
        if (total < target) {
            left++;
        } else {
            right--;
        }
    }
    std::cout << "none" << std::endl;
    return 0;
}
