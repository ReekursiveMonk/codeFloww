def countdown(n):
    if n == 0:
        return 1 / n
    return countdown(n - 1)

try:
    countdown(2)
except ZeroDivisionError:
    result = "caught"
print(result)
