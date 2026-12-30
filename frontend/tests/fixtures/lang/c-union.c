#include <stdio.h>

union Data {
    int i;
    float f;
};

int main(void) {
    union Data u;
    u.i = 65;
    u.f = 2.5f;
    printf("%.1f\n", u.f);
    return 0;
}
