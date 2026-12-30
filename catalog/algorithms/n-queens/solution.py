n = 4
board = [[0] * n for _ in range(n)]

def safe(row, col):
    for r in range(row):
        if board[r][col]:
            return False
        d = row - r
        if col - d >= 0 and board[r][col - d]:
            return False
        if col + d < n and board[r][col + d]:
            return False
    return True

def place(row):
    if row == n:
        return True
    for col in range(n):
        if safe(row, col):
            board[row][col] = 1
            if place(row + 1):
                return True
            board[row][col] = 0
    return False

place(0)
print(board)
