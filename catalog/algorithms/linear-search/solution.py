numbers = [8, 3, 9, 4, 7]
target = 4
found = -1
for i in range(len(numbers)):
    if numbers[i] == target:
        found = i
        break
print(found)
