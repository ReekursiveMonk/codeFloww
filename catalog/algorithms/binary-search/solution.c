#include <stdio.h>

int binary_search(int items[], int n, int target) {
    int low = 0;
    int high = n - 1;
    while (low <= high) {
        int mid = (low + high) / 2;
        if (items[mid] == target) {
            return mid;
        } else if (items[mid] < target) {
            low = mid + 1;
        } else {
            high = mid - 1;
        }
    }
    return -1;
}

int main(void) {
    int numbers[] = {3, 8, 12, 17, 23, 31, 44};
    printf("%d\n", binary_search(numbers, 7, 31));
    return 0;
}
