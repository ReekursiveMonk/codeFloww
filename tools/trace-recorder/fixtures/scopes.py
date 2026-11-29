def square(n):
    result = n * n
    return result

total = 0
for k in [1, 2]:
    total += square(k)
temp = total * 2
del temp
print(total)
