#include <stdio.h>

int main(void) {
    int numbers[] = {14, 7, 31, 9, 22};
    int target = 9;
    int found = -1;
    for (int i = 0; i < 5; i++) {
        if (numbers[i] == target) {
            found = i;
            break;
        }
    }
    printf("%d\n", found);
    return 0;
}
