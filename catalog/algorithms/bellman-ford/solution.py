edges = [(0, 1, 4), (0, 2, 5), (1, 2, -3), (2, 3, 4)]
nodes = 4
dist = [99] * nodes
dist[0] = 0
for _ in range(nodes - 1):
    for u, v, w in edges:
        if dist[u] + w < dist[v]:
            dist[v] = dist[u] + w
print(dist)
