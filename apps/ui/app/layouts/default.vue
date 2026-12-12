<template>
  <div class="shell">
    <header>
      <NuxtLink to="/" class="brand">perf-lab</NuxtLink>
      <nav>
        <NuxtLink to="/">Runs</NuxtLink>
        <NuxtLink to="/compare">Compare</NuxtLink>
        <NuxtLink to="/trends">Trends</NuxtLink>
      </nav>
    </header>
    <main>
      <slot />
    </main>
  </div>
</template>

<style scoped>
.shell {
  max-width: 1200px;
  margin: 0 auto;
  padding: 0 24px 48px;
}

header {
  display: flex;
  align-items: center;
  gap: 32px;
  padding: 16px 0;
  margin-bottom: 8px;
  border-bottom: 1px solid var(--grid);
}

.brand {
  font-weight: 600;
  color: var(--ink);
}

nav {
  display: flex;
  gap: 20px;
}

nav a {
  color: var(--ink-2);
}

nav a.router-link-exact-active {
  color: var(--ink);
  font-weight: 600;
}

main {
  padding-top: 16px;
}
</style>
