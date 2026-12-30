n = 20
prime = [True] * (n + 1)
prime[0] = prime[1] = False
p = 2
while p * p <= n:
    if prime[p]:
        for multiple in range(p * p, n + 1, p):
            prime[multiple] = False
    p += 1
print([i for i in range(n + 1) if prime[i]])
