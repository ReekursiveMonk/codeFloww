activities = [(1, 3), (2, 5), (4, 6), (6, 8), (5, 7)]
activities.sort(key=lambda a: a[1])
chosen = []
last_end = 0
for start, end in activities:
    if start >= last_end:
        chosen.append((start, end))
        last_end = end
print(chosen)
