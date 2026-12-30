#include <stdio.h>
#include <stdbool.h>

int main(void) {
    int edges[5][5] = {
        {0, 1, 1, 0, 0},
        {1, 0, 0, 1, 0},
        {1, 0, 0, 1, 0},
        {0, 1, 1, 0, 1},
        {0, 0, 0, 1, 0},
    };
    bool visited[5] = {true};
    int queue[5] = {0};
    int head = 0;
    int tail = 1;
    while (head < tail) {
        int node = queue[head++];
        printf("%d ", node);
        for (int next = 0; next < 5; next++) {
            if (edges[node][next] && !visited[next]) {
                visited[next] = true;
                queue[tail++] = next;
            }
        }
    }
    printf("\n");
    return 0;
}
