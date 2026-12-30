import heapq

graph = {
    'A': [('B', 4), ('C', 1)],
    'B': [('D', 1)],
    'C': [('B', 2), ('D', 5)],
    'D': [],
}
dist = {'A': 0, 'B': 99, 'C': 99, 'D': 99}
heap = [(0, 'A')]
while heap:
    d, node = heapq.heappop(heap)
    if d > dist[node]:
        continue
    for neighbour, weight in graph[node]:
        if d + weight < dist[neighbour]:
            dist[neighbour] = d + weight
            heapq.heappush(heap, (dist[neighbour], neighbour))
print(dist)
