def dfs(graph, node, seen):
    seen.add(node)
    for nxt in graph[node]:
        if nxt not in seen:
            dfs(graph, nxt, seen)
    return seen

adj = {1: [2, 3], 2: [4], 3: [4], 4: []}
print(sorted(dfs(adj, 1, set())))
