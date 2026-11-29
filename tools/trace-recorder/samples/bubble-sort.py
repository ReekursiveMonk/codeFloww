numbers = [5, 2, 9, 1, 6]
n = len(numbers)

for end in range(n - 1, 0, -1):
    for i in range(end):
        if numbers[i] > numbers[i + 1]:
            numbers[i], numbers[i + 1] = numbers[i + 1], numbers[i]

print(numbers)
