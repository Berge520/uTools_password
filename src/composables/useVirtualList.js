import { ref, reactive, computed, watch } from 'vue'

// 卡片布局常量（composable 内外共用：键盘导航定位也要用）
export const EST_H = 104
export const CARD_GAP = 10

// 列表虚拟化 + 自绘滚动条。
// 只渲染可视区 ± 余量的卡片，1000+ 条滚动不卡顿；滚动条用 JS 绘制，
// 因为 uTools 环境忽略 ::-webkit-scrollbar。
//
// 参数：
//   filtered    - computed/ref，过滤后的条目数组
//   resetKeys   - 数组，元素为 ref/getter；变化时滚动回顶并清除选中
//   onReset     - 可选回调，重置时调用（用于清除键盘选中 navIndex）
export function useVirtualList (filtered, resetKeys = [], onReset) {
  const listRef = ref(null)
  const listViewH = ref(600)
  const scrollTop = ref(0)
  const heightCache = reactive({})
  const cardEls = new Map()
  let listResizeObserver = null
  const OVERSCAN_PX = 300

  function onListScroll () {
    if (listRef.value) scrollTop.value = listRef.value.scrollTop
  }

  const sb = computed(() => {
    const ch = layout.value.totalH || 0
    if (ch <= listViewH.value + 1) return { show: false, h: 0, top: 0 }
    const h = Math.max(30, Math.round((listViewH.value * listViewH.value) / ch))
    const maxTop = listViewH.value - h
    const top = maxTop <= 0 ? 0 : Math.round((scrollTop.value / (ch - listViewH.value)) * maxTop)
    return { show: true, h, top }
  })

  const sbDragging = ref(false)
  let sbDragStartY = 0
  let sbDragStartScroll = 0

  function onSbDown (e) {
    if (!sb.value.show) return
    e.preventDefault()
    sbDragging.value = true
    sbDragStartY = e.clientY
    sbDragStartScroll = scrollTop.value
    window.addEventListener('mousemove', onSbMove)
    window.addEventListener('mouseup', onSbUp)
  }

  function onSbMove (e) {
    if (!sbDragging.value) return
    const ch = layout.value.totalH || 0
    const trackH = listViewH.value - sb.value.h
    if (ch <= listViewH.value || trackH <= 0) return
    const dy = e.clientY - sbDragStartY
    const target = sbDragStartScroll + (dy / trackH) * (ch - listViewH.value)
    const clamped = Math.max(0, Math.min(target, ch - listViewH.value))
    if (listRef.value) listRef.value.scrollTop = clamped
    scrollTop.value = clamped
  }

  function onSbUp () {
    sbDragging.value = false
    window.removeEventListener('mousemove', onSbMove)
    window.removeEventListener('mouseup', onSbUp)
  }

  function setCardRef (id, el) {
    if (!el) { cardEls.delete(id); return }
    cardEls.set(id, el)
    if (heightCache[id] != null) return
    requestAnimationFrame(() => {
      const dom = cardEls.get(id)
      if (dom) {
        const h = dom.getBoundingClientRect().height
        if (h > 0) heightCache[id] = h
      }
    })
  }

  const layout = computed(() => {
    const list = filtered.value
    const n = list.length
    if (!n) return { visible: [], topPx: 0, bottomPx: 0, totalH: 0 }
    const prefix = new Array(n + 1)
    prefix[0] = 0
    for (let i = 0; i < n; i++) prefix[i + 1] = prefix[i] + (heightCache[list[i].id] || EST_H) + CARD_GAP
    const totalH = prefix[n] - CARD_GAP
    const top = Math.min(scrollTop.value, totalH)
    let start = 0
    while (start < n - 1 && prefix[start + 1] <= top) start++
    let end = start
    const limit = top + listViewH.value + OVERSCAN_PX
    while (end < n - 1 && prefix[end + 1] < limit) end++
    return {
      visible: list.slice(start, end + 1),
      topPx: Math.max(0, prefix[start]),
      bottomPx: Math.max(0, totalH - prefix[end + 1]),
      totalH
    }
  })

  // 重置触发器：变化时回顶、清选中
  const sources = resetKeys.map(k => () => (typeof k === 'function' ? k() : k.value))
  watch(sources, () => {
    if (typeof onReset === 'function') onReset()
    scrollTop.value = 0
    if (listRef.value) listRef.value.scrollTop = 0
  })

  // 容器高度自适应：ResizeObserver 变化后更新可视高度
  function observeList () {
    if (!listRef.value || typeof ResizeObserver === 'undefined') return
    listResizeObserver = new ResizeObserver(() => {
      if (listRef.value) listViewH.value = listRef.value.clientHeight || 600
    })
    listResizeObserver.observe(listRef.value)
  }
  function stopObserve () {
    if (listResizeObserver) { listResizeObserver.disconnect(); listResizeObserver = null }
  }

  return {
    listRef, listViewH, scrollTop, heightCache, cardEls,
    onListScroll, sb, sbDragging, onSbDown, onSbMove, onSbUp,
    setCardRef, layout, observeList, stopObserve
  }
}
