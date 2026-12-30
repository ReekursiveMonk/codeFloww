base, exponent = 3, 13
result = 1
while exponent > 0:
    if exponent % 2 == 1:
        result *= base
    base *= base
    exponent //= 2
print(result)
