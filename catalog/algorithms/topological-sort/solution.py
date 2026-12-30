graph = {'shop': ['cook'], 'cook': ['eat'], 'wash': ['cook'], 'eat': []}
incoming = {node: 0 for node in graph}
for node in graph:
    for nxt in graph[node]:
        incoming[nxt] += 1
ready = [node for node in graph if incoming[node] == 0]
order = []
while ready:
    node = ready.pop(0)
    order.append(node)
    for nxt in graph[node]:
        incoming[nxt] -= 1
        if incoming[nxt] == 0:
            ready.append(nxt)
print(order)
