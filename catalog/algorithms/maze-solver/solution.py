maze = [
    [0, 1, 0],
    [0, 0, 0],
    [1, 1, 0],
]
path = [[0] * 3 for _ in range(3)]

def solve(r, c):
    if r == 2 and c == 2:
        path[r][c] = 1
        return True
    if r < 0 or c < 0 or r > 2 or c > 2 or maze[r][c] == 1 or path[r][c] == 1:
        return False
    path[r][c] = 1
    if solve(r + 1, c) or solve(r, c + 1) or solve(r - 1, c) or solve(r, c - 1):
        return True
    path[r][c] = 0
    return False

print(solve(0, 0), path)
