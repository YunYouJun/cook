<script setup lang="ts">
const qrPath = 'M4,4h7v1h-7zM12,4h3v1h-3zM16,4h1v1h-1zM19,4h1v1h-1zM21,4h2v1h-2zM24,4h1v1h-1zM26,4h7v1h-7zM4,5h1v1h-1zM10,5h1v1h-1zM15,5h1v1h-1zM18,5h2v1h-2zM21,5h1v1h-1zM23,5h1v1h-1zM26,5h1v1h-1zM32,5h1v1h-1zM4,6h1v1h-1zM6,6h3v1h-3zM10,6h1v1h-1zM14,6h1v1h-1zM17,6h2v1h-2zM20,6h3v1h-3zM24,6h1v1h-1zM26,6h1v1h-1zM28,6h3v1h-3zM32,6h1v1h-1zM4,7h1v1h-1zM6,7h3v1h-3zM10,7h1v1h-1zM12,7h6v1h-6zM19,7h1v1h-1zM22,7h2v1h-2zM26,7h1v1h-1zM28,7h3v1h-3zM32,7h1v1h-1zM4,8h1v1h-1zM6,8h3v1h-3zM10,8h1v1h-1zM12,8h1v1h-1zM16,8h5v1h-5zM22,8h1v1h-1zM26,8h1v1h-1zM28,8h3v1h-3zM32,8h1v1h-1zM4,9h1v1h-1zM10,9h1v1h-1zM12,9h5v1h-5zM18,9h1v1h-1zM21,9h3v1h-3zM26,9h1v1h-1zM32,9h1v1h-1zM4,10h7v1h-7zM12,10h1v1h-1zM14,10h1v1h-1zM16,10h1v1h-1zM18,10h1v1h-1zM20,10h1v1h-1zM22,10h1v1h-1zM24,10h1v1h-1zM26,10h7v1h-7zM12,11h3v1h-3zM20,11h5v1h-5zM4,12h1v1h-1zM8,12h1v1h-1zM10,12h4v1h-4zM15,12h5v1h-5zM21,12h1v1h-1zM24,12h6v1h-6zM32,12h1v1h-1zM4,13h1v1h-1zM7,13h1v1h-1zM9,13h1v1h-1zM18,13h2v1h-2zM21,13h2v1h-2zM26,13h1v1h-1zM28,13h5v1h-5zM5,14h2v1h-2zM10,14h2v1h-2zM14,14h2v1h-2zM17,14h2v1h-2zM20,14h1v1h-1zM22,14h1v1h-1zM24,14h1v1h-1zM28,14h1v1h-1zM32,14h1v1h-1zM4,15h1v1h-1zM8,15h2v1h-2zM11,15h3v1h-3zM15,15h1v1h-1zM17,15h1v1h-1zM20,15h2v1h-2zM23,15h1v1h-1zM25,15h1v1h-1zM27,15h1v1h-1zM29,15h1v1h-1zM31,15h2v1h-2zM4,16h3v1h-3zM8,16h3v1h-3zM13,16h3v1h-3zM17,16h1v1h-1zM19,16h1v1h-1zM21,16h5v1h-5zM27,16h1v1h-1zM31,16h1v1h-1zM6,17h1v1h-1zM8,17h1v1h-1zM11,17h2v1h-2zM14,17h1v1h-1zM17,17h3v1h-3zM21,17h2v1h-2zM26,17h7v1h-7zM5,18h3v1h-3zM9,18h2v1h-2zM14,18h1v1h-1zM16,18h1v1h-1zM19,18h2v1h-2zM22,18h1v1h-1zM25,18h3v1h-3zM29,18h2v1h-2zM32,18h1v1h-1zM4,19h4v1h-4zM9,19h1v1h-1zM11,19h1v1h-1zM13,19h2v1h-2zM16,19h1v1h-1zM18,19h7v1h-7zM26,19h2v1h-2zM31,19h2v1h-2zM4,20h2v1h-2zM9,20h3v1h-3zM15,20h4v1h-4zM20,20h2v1h-2zM24,20h2v1h-2zM27,20h1v1h-1zM31,20h1v1h-1zM4,21h3v1h-3zM9,21h1v1h-1zM11,21h1v1h-1zM22,21h1v1h-1zM24,21h6v1h-6zM31,21h2v1h-2zM6,22h2v1h-2zM10,22h1v1h-1zM12,22h1v1h-1zM14,22h8v1h-8zM24,22h4v1h-4zM30,22h1v1h-1zM32,22h1v1h-1zM7,23h2v1h-2zM11,23h1v1h-1zM13,23h5v1h-5zM19,23h1v1h-1zM21,23h2v1h-2zM24,23h4v1h-4zM31,23h2v1h-2zM4,24h2v1h-2zM7,24h1v1h-1zM10,24h2v1h-2zM15,24h3v1h-3zM21,24h1v1h-1zM23,24h7v1h-7zM32,24h1v1h-1zM12,25h1v1h-1zM15,25h6v1h-6zM23,25h2v1h-2zM28,25h1v1h-1zM32,25h1v1h-1zM4,26h7v1h-7zM12,26h2v1h-2zM15,26h2v1h-2zM19,26h1v1h-1zM21,26h1v1h-1zM23,26h2v1h-2zM26,26h1v1h-1zM28,26h3v1h-3zM32,26h1v1h-1zM4,27h1v1h-1zM10,27h1v1h-1zM18,27h4v1h-4zM23,27h2v1h-2zM28,27h1v1h-1zM31,27h2v1h-2zM4,28h1v1h-1zM6,28h3v1h-3zM10,28h1v1h-1zM12,28h2v1h-2zM17,28h3v1h-3zM21,28h1v1h-1zM23,28h7v1h-7zM4,29h1v1h-1zM6,29h3v1h-3zM10,29h1v1h-1zM13,29h3v1h-3zM19,29h2v1h-2zM23,29h3v1h-3zM27,29h1v1h-1zM32,29h1v1h-1zM4,30h1v1h-1zM6,30h3v1h-3zM10,30h1v1h-1zM13,30h2v1h-2zM17,30h1v1h-1zM19,30h1v1h-1zM21,30h1v1h-1zM23,30h2v1h-2zM29,30h4v1h-4zM4,31h1v1h-1zM10,31h1v1h-1zM13,31h1v1h-1zM21,31h1v1h-1zM24,31h3v1h-3zM29,31h1v1h-1zM31,31h2v1h-2zM4,32h7v1h-7zM12,32h2v1h-2zM15,32h1v1h-1zM19,32h1v1h-1zM21,32h2v1h-2zM24,32h1v1h-1zM28,32h2v1h-2zM31,32h1v1h-1z'
</script>

<template>
  <div class="qr-card vp-raw">
    <div class="qr-frame">
      <svg
        class="qr-svg"
        viewBox="0 0 37 37"
        width="160"
        height="160"
        shape-rendering="crispEdges"
        role="img"
        aria-label="扫描二维码前往 App Store 下载云食册 iOS 版"
      >
        <rect width="37" height="37" fill="#ffffff" />
        <path :d="qrPath" fill="#0f172a" />
      </svg>
    </div>
    <p class="qr-title">
      iPhone 相机扫码，直达 App Store
    </p>
    <p class="qr-sub">
      免费下载 · 支持 iPhone / iPad
    </p>
  </div>
</template>

<style scoped>
.qr-card {
  display: grid;
  justify-items: center;
  text-align: center;
  padding: 20px 22px 18px;
  border-radius: 24px;
  border: 1px solid var(--cook-glass-border);
  background: var(--cook-surface-elevated);
  box-shadow: var(--cook-glass-shadow);
  transition: transform 0.25s cubic-bezier(0.22, 1, 0.36, 1);
}

.qr-card:hover {
  transform: translateY(-2px);
}

.qr-frame {
  padding: 8px;
  border-radius: 18px;
  background: #ffffff;
  box-shadow:
    inset 0 0 0 1px rgba(15, 23, 42, 0.08),
    0 10px 24px -14px rgba(15, 23, 42, 0.24);
  transition: transform 0.25s cubic-bezier(0.22, 1, 0.36, 1);
}

.qr-card:hover .qr-frame {
  transform: scale(1.03);
}

.qr-svg {
  display: block;
  width: 152px;
  height: 152px;
  border-radius: 10px;
}

.qr-title {
  margin-top: 14px;
  color: var(--cook-hero-text);
  font-size: 14px;
  font-weight: 650;
  line-height: 1.4;
}

.qr-sub {
  margin-top: 3px;
  color: var(--cook-hero-muted);
  font-size: 12px;
  line-height: 1.4;
}

@media (prefers-reduced-motion: reduce) {
  .qr-card,
  .qr-frame {
    transition: none;
  }
  .qr-card:hover,
  .qr-card:hover .qr-frame {
    transform: none;
  }
}
</style>
