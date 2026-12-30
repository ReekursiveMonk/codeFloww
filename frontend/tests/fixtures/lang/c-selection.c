#include <stdio.h>

void selection_sort(int numbers[], int n) {
    for (int start = 0; start < n - 1; start++) {
        int smallest = start;
        for (int i = start + 1; i < n; i++) {
            if (numbers[i] < numbers[smallest]) {
                smallest = i;
            }
        }
        int temp = numbers[start];
        numbers[start] = numbers[smallest];
        numbers[smallest] = temp;
    }
}

int main(void) {
    int values[] = {29, 10, 14, 37, 13};
    int n = sizeof values / sizeof values[0];
    selection_sort(values, n);
    for (int i = 0; i < n; i++) {
        printf("%d ", values[i]);
    }
    printf("\n");
    return 0;
}
