scores = [42, 17, 68, 29, 91, 55]
largest = scores[0]

for score in scores:
    if score > largest:
        largest = score

print("Largest score:", largest)
