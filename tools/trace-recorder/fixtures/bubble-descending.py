scores = [3, 8, 1, 8]

for end in range(len(scores) - 1, 0, -1):
    for i in range(end):
        if scores[i] < scores[i + 1]:
            scores[i], scores[i + 1] = scores[i + 1], scores[i]

print(scores)
