#include <stdio.h>

int gcd(int a, int b) {
    while (b != 0) {
        int rest = a % b;
        a = b;
        b = rest;
    }
    return a;
}

int main(void) {
    printf("%d\n", gcd(48, 18));
    return 0;
}
