previous = 0
current = 1
for step in range(5):
    following = previous + current
    previous = current
    current = following
print(current)
