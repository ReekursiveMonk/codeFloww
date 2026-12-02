numbers = [8, 5, 3, 5]
target = 5
found_at = -1

for i in range(len(numbers)):
    if numbers[i] == target:
        found_at = i
        break

print("Found at index", found_at)
