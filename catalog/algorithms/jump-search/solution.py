numbers = [1, 3, 5, 7, 9, 11, 13, 15, 17]
target = 13
step = int(len(numbers) ** 0.5)
prev = 0
while prev < len(numbers) and numbers[min(prev + step, len(numbers)) - 1] < target:
    prev += step
found = -1
for i in range(prev, min(prev + step, len(numbers))):
    if numbers[i] == target:
        found = i
print(found)
