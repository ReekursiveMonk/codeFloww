edges = [(1, 'B', 'C'), (2, 'A', 'B'), (3, 'A', 'C'), (4, 'B', 'D'), (5, 'C', 'D')]
names = ['A', 'B', 'C', 'D']
parent = [0, 1, 2, 3]

def find(i):
    while parent[i] != i:
        i = parent[i]
    return i

tree = []
for w, u, v in sorted(edges):
    a = find(names.index(u))
    b = find(names.index(v))
    if a != b:
        parent[a] = b
        tree.append((u, v, w))
print(tree)
