graph = {
    'a': [('b', 4), ('c', 1)],
    'b': [('d', 1)],
    'c': [('b', 2), ('d', 5)],
    'd': [],
}
dist = {'a': 0, 'b': 99, 'c': 99, 'd': 99}
done = set()
while len(done) < len(graph):
    u = min((n for n in graph if n not in done), key=lambda n: dist[n])
    done.add(u)
    for v, w in graph[u]:
        if dist[u] + w < dist[v]:
            dist[v] = dist[u] + w
print(dist)
