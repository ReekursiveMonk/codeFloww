#include <iostream>
#include <vector>

int search(const std::vector<int>& a, int target) {
    int low = 0;
    int high = (int)a.size() - 1;
    while (low <= high) {
        int mid = (low + high) / 2;
        if (a[mid] == target) {
            return mid;
        }
        if (a[mid] < target) {
            low = mid + 1;
        } else {
            high = mid - 1;
        }
    }
    return -1;
}

int main() {
    std::vector<int> sorted = {2, 5, 8, 12, 16, 23, 38, 56};
    std::cout << search(sorted, 23) << std::endl;
    return 0;
}
