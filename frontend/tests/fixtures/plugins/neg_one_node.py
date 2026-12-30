class Node:
    def __init__(self, v):
        self.v = v
        self.next = None

single = Node(3)
single.v = 4
print(single.v)
