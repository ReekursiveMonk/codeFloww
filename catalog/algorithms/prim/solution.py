graph = {
    'A': {'B': 2, 'C': 3},
    'B': {'A': 2, 'C': 1, 'D': 4},
    'C': {'A': 3, 'B': 1, 'D': 5},
    'D': {'B': 4, 'C': 5},
}
in_tree = ['A']
total = 0
while len(in_tree) < len(graph):
    best = None
    for u in in_tree:
        for v, w in graph[u].items():
            if v not in in_tree and (best is None or w < best[2]):
                best = (u, v, w)
    in_tree.append(best[1])
    total += best[2]
print(in_tree, total)
