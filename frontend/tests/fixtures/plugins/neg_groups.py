words = ['ant', 'bee', 'ape', 'bat', 'cow']
groups = {}
for w in words:
    groups.setdefault(w[0], []).append(w)
counts = {k: len(v) for k, v in groups.items()}
print(counts)
