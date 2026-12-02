numbers = []
target = 7
found_at = -1

for i in range(len(numbers)):
    if numbers[i] == target:
        found_at = i
        break

print("Found at index", found_at)
