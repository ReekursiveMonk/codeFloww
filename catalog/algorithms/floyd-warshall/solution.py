INF = 99
dist = [
    [0, 3, INF],
    [INF, 0, 1],
    [2, INF, 0],
]
n = len(dist)
for k in range(n):
    for i in range(n):
        for j in range(n):
            if dist[i][k] + dist[k][j] < dist[i][j]:
                dist[i][j] = dist[i][k] + dist[k][j]
print(dist)
