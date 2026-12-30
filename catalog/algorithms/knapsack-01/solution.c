#include <stdio.h>

int main(void) {
    int weights[] = {1, 3, 4};
    int values[] = {15, 20, 30};
    int capacity = 5;
    int best[4][6] = {0};
    for (int i = 1; i <= 3; i++) {
        for (int w = 1; w <= capacity; w++) {
            best[i][w] = best[i - 1][w];
            if (weights[i - 1] <= w) {
                int with_item = values[i - 1] + best[i - 1][w - weights[i - 1]];
                if (with_item > best[i][w]) {
                    best[i][w] = with_item;
                }
            }
        }
    }
    printf("%d\n", best[3][capacity]);
    return 0;
}
