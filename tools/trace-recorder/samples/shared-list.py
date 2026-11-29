original = [1, 2, 3]
alias = original
copy = original.copy()

alias.append(4)
copy.append(99)

print("original:", original)
print("copy:", copy)
