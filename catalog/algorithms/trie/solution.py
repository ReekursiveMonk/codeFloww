root = {}
for word in ['car', 'cat', 'do']:
    node = root
    for letter in word:
        if letter not in node:
            node[letter] = {}
        node = node[letter]
    node['$'] = True

def starts_with(prefix):
    node = root
    for letter in prefix:
        if letter not in node:
            return False
        node = node[letter]
    return True

print(starts_with('ca'), starts_with('cd'))
