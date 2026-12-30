graph = {1: [2], 2: [3], 3: [4], 4: [2]}
visited = []
on_path = []

def has_cycle(node):
    visited.append(node)
    on_path.append(node)
    for nxt in graph[node]:
        if nxt in on_path:
            return True
        if nxt not in visited and has_cycle(nxt):
            return True
    on_path.remove(node)
    return False

print(has_cycle(1))
