#include <stdio.h>

int main(void) {
    int fib[8] = {0, 1};
    for (int i = 2; i < 8; i++) {
        fib[i] = fib[i - 1] + fib[i - 2];
    }
    printf("%d\n", fib[7]);
    return 0;
}
