def dfs(graph, node, visited):
    visited.append(node)
    for neighbour in graph[node]:
        if neighbour not in visited:
            dfs(graph, neighbour, visited)

graph = {1: [2, 3], 2: [4], 3: [4, 5], 4: [], 5: []}
order = []
dfs(graph, 1, order)
print(order)
