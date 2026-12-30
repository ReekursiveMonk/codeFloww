#include <stdio.h>

int main(void) {
    int numbers[] = {7, 3, 5, 1};
    int n = sizeof numbers / sizeof numbers[0];
    for (int i = 1; i < n; i++) {
        int current = numbers[i];
        int j = i - 1;
        while (j >= 0 && numbers[j] > current) {
            numbers[j + 1] = numbers[j];
            j--;
        }
        numbers[j + 1] = current;
    }
    for (int i = 0; i < n; i++) {
        printf("%d ", numbers[i]);
    }
    printf("\n");
    return 0;
}
