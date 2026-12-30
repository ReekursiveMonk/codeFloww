class Node:
    def __init__(self, value, left=None, right=None):
        self.value = value
        self.left = left
        self.right = right

root = Node(1, Node(2, Node(4)), Node(3, None, Node(5)))
queue = [root]
order = []
while queue:
    node = queue.pop(0)
    order.append(node.value)
    if node.left:
        queue.append(node.left)
    if node.right:
        queue.append(node.right)
print(order)
