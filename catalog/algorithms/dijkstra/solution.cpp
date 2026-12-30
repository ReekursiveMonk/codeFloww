#include <iostream>
#include <vector>

int main() {
    const int INF = 1000;
    std::vector<std::vector<std::pair<int, int>>> graph = {
        {{1, 4}, {2, 1}},
        {{3, 1}},
        {{1, 2}, {3, 5}},
        {},
    };
    std::vector<int> dist = {0, INF, INF, INF};
    std::vector<bool> done(4, false);
    for (int round = 0; round < 4; round++) {
        int u = -1;
        for (int i = 0; i < 4; i++) {
            if (!done[i] && (u == -1 || dist[i] < dist[u])) {
                u = i;
            }
        }
        done[u] = true;
        for (auto edge : graph[u]) {
            if (dist[u] + edge.second < dist[edge.first]) {
                dist[edge.first] = dist[u] + edge.second;
            }
        }
    }
    for (int d : dist) {
        std::cout << d << " ";
    }
    std::cout << std::endl;
    return 0;
}
