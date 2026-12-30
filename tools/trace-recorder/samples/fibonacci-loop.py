count = 8
sequence = [0, 1]
while len(sequence) < count:
    a = sequence[-2]
    b = sequence[-1]
    sequence.append(a + b)
print(sequence)
