def is_even(n):
    return n % 2 == 0

def describe(n):
    if is_even(n):
        return "even"
    return "odd"

words = [describe(3), describe(4)]
print(words)
