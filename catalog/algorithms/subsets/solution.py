items = ['a', 'b', 'c']
chosen = []
result = []

def explore(i):
    if i == len(items):
        result.append(''.join(chosen))
        return
    explore(i + 1)
    chosen.append(items[i])
    explore(i + 1)
    chosen.pop()

explore(0)
print(result)
