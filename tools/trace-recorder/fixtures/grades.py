def grade(score):
    if score >= 90:
        label = "A"
    elif score >= 75:
        label = "B"
    else:
        label = "C"
    return label

results = []
for s in [95, 80, 60]:
    results.append(grade(s))
print(results)
