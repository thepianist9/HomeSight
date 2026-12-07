import {Button} from "UIKit.lspkg/Scripts/Components/Button/Button"
import {addContentToElement} from "UIKit.lspkg/Scripts/Components/Content/ElementContentFactory"
import {FlexLayout} from "UIKit.lspkg/Scripts/Components/Layout2D/Flex/FlexLayout"
import {FlexItem} from "UIKit.lspkg/Scripts/Components/Layout2D/Flex/FlexItem"
import {FlexDirection, FlexJustify, FlexAlign} from "UIKit.lspkg/Scripts/Components/Layout2D/Flex/FlexTypes"
import {createChildSceneObjectWithParentLayer} from "UIKit.lspkg/Scripts/Utility/SceneUtilities"
import {Palette, fadeIn, fadeOut, isFading, makeIconBadge, makeLabel, makeSurface, playTap, popIn, styleText} from "./UiStyle"
import {GazeDwell} from "./GazeDwell"
import {RoundedRectangle} from "UIKit.lspkg/Scripts/Visuals/RoundedRectangle/RoundedRectangle"
import {ElementContent} from "UIKit.lspkg/Scripts/Components/Content/ElementContent"

export type CardOption = {
  /** SceneObject name of the button (stable, used by tests). */
  id: string
  label: string
  width: number
  primary: boolean
  icon?: Texture
  onPress: () => void
}

/**
 * A notification card about 20 x 8 cm, built with UIKit.
 *
 * Minimal layout: accent icon badge on the left, then title and one line.
 * Once the alert is attended to it fades away (dismiss()).
 * The whole card is one pinch target. Pinching it reveals the option buttons
 * underneath (or the options can be shown straight away, e.g. the oven's Cancel).
 * Hide the whole card by disabling this SceneObject (one host carries everything).
 */
@component
export class AlertCard extends BaseScriptComponent {
  @input
  @hint("SceneObject name for the card button (stable, used by tests).")
  cardId: string = "DoorbellCard"

  @input
  title: string = "Doorbell"

  @input
  subtitle: string = "Someone is at the front door"

  @input
  @allowUndefined
  icon: Texture

  @input("vec4", "{0.35,0.95,1.0,1.0}")
  @widget(new ColorWidget())
  accentColor: vec4 = new vec4(0.35, 0.95, 1.0, 1.0)

  @input
  cardWidth: number = 19

  @input
  cardHeight: number = 6.5

  @input
  optionHeight: number = 4.2

  @input
  @hint("Start as a small pill (icon and title) at the source; pinching it, or looking at it, opens the card and its actions.")
  compact: boolean = true

  private built = false
  private cardButton: Button
  private optionsRoot: SceneObject
  private optionButtons = new Map<string, Button>()
  private optionsShown = false
  private revealOnPinch = true
  private optionsShownAt = -1
  private full: SceneObject
  private pill: SceneObject | null = null
  private pillBack: RoundedRectangle | null = null
  private pillTitle: ElementContent | null = null
  private pillShownAt = 0
  private optionLabels = new Map<string, ElementContent>()

  /** Fires when the card itself is pinched. */
  onCardPinched: () => void = () => {}

  get isOpen(): boolean {
    return this.optionsShown
  }

  get isVisible(): boolean {
    return this.sceneObject.isEnabledInHierarchy
  }

  get cardInteractableObject(): SceneObject {
    return this.cardButton.getSceneObject()
  }

  getOptionButton(id: string): Button | undefined {
    return this.optionButtons.get(id)
  }

  /**
   * Builds the card. Call once, before the card is first shown.
   * @param options option buttons shown under the card
   * @param revealOnPinch true: options appear when the card is pinched; false: shown at once
   */
  build(options: CardOption[], revealOnPinch: boolean): void {
    if (this.built) return
    this.built = true
    this.revealOnPinch = revealOnPinch
    const W = this.cardWidth
    const H = this.cardHeight
    const accent = this.accentColor
    this.full = createChildSceneObjectWithParentLayer(`${this.cardId}_Full`, this.sceneObject)
    if (this.compact) this.buildPill(accent)
    const host = this.full

    // Backdrop: a dark, neutral container so the bright text reads against any room.
    // Colour stays on the icon badge only.
    makeSurface(host, `${this.cardId}_Backdrop`, {
      size: new vec2(W, H),
      pos: new vec3(0, 0, -0.05),
      radius: H / 2,
      fill: Palette.surface,
      border: Palette.edge,
      borderSize: 0.08,
    })

    // Card: one UIKit button over the backdrop, the pinch target.
    const cardObj = createChildSceneObjectWithParentLayer(this.cardId, host)
    this.cardButton = cardObj.createComponent(Button.getTypeName()) as Button
    this.cardButton.setVariant({theme: "System3", shape: "Rectangle", style: "Ghost"})
    this.cardButton.size = new vec3(W, H, 1)
    this.cardButton.cornerRadius = H / 2
    this.cardButton.initialize()
    this.cardButton.onTriggerUp.add(() => {
      if (this.revealOnPinch && !this.optionsShown) {
        playTap()
        this.showOptions()
      }
      this.onCardPinched()
    })

    // Contents.
    const pad = 1.0
    const badgeD = 4.2
    const badgeX = -W / 2 + pad + badgeD / 2
    makeIconBadge(cardObj, `${this.cardId}_Badge`, this.icon, accent, badgeD, new vec3(badgeX, 0, 0.15))
    const textLeft = badgeX + badgeD / 2 + 1.0
    const textW = W / 2 - pad - textLeft
    const textX = textLeft + textW / 2
    this.titleLabel = makeLabel(cardObj, `${this.cardId}_Title`, this.title, {size: 48, pos: new vec3(textX, 1.15, 0.15), width: textW, height: 2.4})
    this.subtitleLabel = makeLabel(cardObj, `${this.cardId}_Subtitle`, this.subtitle, {
      size: 33,
      pos: new vec3(textX, -1.25, 0.15),
      width: textW,
      color: Palette.textDim,
    })

    // Options row: a Flex row floated just under the card.
    this.optionsRoot = createChildSceneObjectWithParentLayer(`${this.cardId}_Options`, host)
    const gap = 1.6
    this.optionsRoot.getTransform().setLocalPosition(new vec3(0, -(H / 2 + gap + this.optionHeight / 2), 0.2))
    const row = this.optionsRoot.createComponent(FlexLayout.getTypeName()) as FlexLayout
    row.direction = FlexDirection.Row
    row.justifyContent = FlexJustify.Center
    row.alignItems = FlexAlign.Center
    row.width = W + 4
    row.height = this.optionHeight
    row.columnGap = 1.2

    for (const opt of options) {
      const btn = makeOptionButton(this.optionsRoot, opt, this.optionHeight)
      const shownAt = () => (this.optionsShown && this.full.enabled ? this.optionsShownAt : Infinity)
      onDeliberatePress(btn, shownAt, opt.onPress)
      // Hands-free: looking at an action presses it.
      GazeDwell.add(btn.getSceneObject(), opt.width, this.optionHeight, opt.onPress, shownAt)
      this.optionLabels.set(opt.id, (btn as any).__content)
      this.optionButtons.set(opt.id, btn)
    }
    row.refreshChildren()

    this.optionsShown = !revealOnPinch
    this.optionsRoot.enabled = this.optionsShown
  }

  /** Reset to the closed state (options hidden when they reveal on pinch). */
  private titleLabel: ReturnType<typeof makeLabel> | null = null
  private subtitleLabel: ReturnType<typeof makeLabel> | null = null

  /** Other words for this showing; with none, the ones it was built with. */
  setText(title: string = this.title, subtitle: string = this.subtitle): void {
    if (this.titleLabel) this.titleLabel.text = title
    if (this.subtitleLabel) this.subtitleLabel.text = subtitle
    if (this.pillTitle) {
      this.pillTitle.text = title
      this.sizePill(title)
    }
  }

  /** Another label on an action for this showing. */
  setOptionLabel(id: string, text: string): void {
    const c = this.optionLabels.get(id)
    if (c) c.text = text
  }

  /** Showing only the small pill (not yet opened). */
  get isCompact(): boolean {
    return !!this.pill && this.pill.enabled
  }

  /** The small pill: the icon and the title, nothing else. Its accent ring says which sound it is. */
  private buildPill(accent: vec4): void {
    const o = (this.pill = createChildSceneObjectWithParentLayer(`${this.cardId}_Pill`, this.sceneObject))
    const h = 4.4
    this.pillBack = makeSurface(o, `${this.cardId}_PillBack`, {size: new vec2(12, h), pos: new vec3(0, 0, -0.05), radius: h / 2, fill: Palette.surface, border: accent, borderSize: 0.1})
    makeIconBadge(o, `${this.cardId}_PillBadge`, this.icon, accent, 3.2, new vec3(0, 0, 0.15))
    this.pillTitle = makeLabel(o, `${this.cardId}_PillTitle`, this.title, {size: 40, pos: new vec3(0, 0, 0.15), width: 14, height: 2.2})
    const btnObj = createChildSceneObjectWithParentLayer(`${this.cardId}_PillOpen`, o)
    btnObj.getTransform().setLocalPosition(new vec3(0, 0, 0.3))
    const b = btnObj.createComponent(Button.getTypeName()) as Button
    b.setVariant({theme: "System3", shape: "Capsule", style: "Ghost"})
    b.size = new vec3(19, h, 1)
    b.initialize()
    onDeliberatePress(b, () => this.pillShownAt, () => this.expand(), 0.3)
    GazeDwell.add(btnObj, 19, h, () => this.expand(), () => this.pillShownAt)
    this.sizePill(this.title)
  }

  private sizePill(title: string): void {
    if (!this.pill || !this.pillBack || !this.pillTitle) return
    const w = Math.max(10, Math.min(19, 6.4 + title.length * 0.66))
    this.pillBack.size = new vec2(w, 4.4)
    const badge = this.pill.getChild(1)
    badge.getTransform().setLocalPosition(new vec3(-w / 2 + 2.3, 0, 0.15))
    // The title is left-aligned in a 14-wide box: its left edge goes just right of the icon.
    this.pillTitle.getSceneObject().getTransform().setLocalPosition(new vec3(-w / 2 + 4.5 + 7, 0, 0.15))
  }

  /** From the pill to the whole card, with its actions. */
  expand(): void {
    if (!this.pill || !this.pill.enabled) return
    this.pill.enabled = false
    this.full.enabled = true
    popIn(this.full, this, 0.22)
    this.showOptions()
    print(`[Alert] ${this.cardId} opened`)
    this.onCardPinched()
  }

  reset(): void {
    if (!this.built) return
    this.optionsShown = !this.revealOnPinch
    this.optionsRoot.enabled = this.optionsShown
    if (this.pill) {
      this.pill.enabled = true
      this.full.enabled = false
      this.pillShownAt = getTime()
    }
    this.optionsShownAt = getTime()
    fadeIn(this.sceneObject, this)
  }

  /** The alert has been attended to: fade it away. */
  dismiss(done?: () => void): void {
    fadeOut(this.sceneObject, this, 0.6, done)
  }

  /** True once dismissed (fading or hidden). */
  get isDismissing(): boolean {
    return isFading(this.sceneObject) || !this.sceneObject.enabled
  }

  showOptions(): void {
    this.optionsShownAt = getTime()
    this.optionsShown = true
    this.optionsRoot.enabled = true
    popIn(this.optionsRoot, this, 0.2)
  }

}

/** A pill-shaped UIKit option button with an optional leading icon. */
export function makeOptionButton(parent: SceneObject, opt: CardOption, height: number): Button {
  const obj = createChildSceneObjectWithParentLayer(opt.id, parent)
  const item = obj.createComponent(FlexItem.getTypeName()) as FlexItem
  item.overrideWidth = opt.width
  item.overrideHeight = height
  item.flexShrink = 0
  const btn = obj.createComponent(Button.getTypeName()) as Button
  btn.setVariant({theme: "System3", shape: "Capsule", style: opt.primary ? "Primary" : "Secondary"})
  btn.size = new vec3(opt.width, height, 1)
  btn.initialize()
  const c = addContentToElement(obj, {text: opt.label, textSize: 40, leadingIcon: opt.icon, spacing: 0.6})
  if (opt.icon) c.leadingIconSize = height * 0.4
  styleText(c, 0.4)
  ;(btn as any).__content = c
  return btn
}

/**
 * Run `fn` only for a deliberate press: a pinch that both started and ended on the button,
 * starting at least `settle` seconds after it appeared (`shownAt()`). The pinch that opened a
 * panel, or a jittery pinch, can then never select a button that just appeared under the hand.
 */
export function onDeliberatePress(btn: Button, shownAt: () => number, fn: () => void, settle = 0.8): void {
  let armed = false
  btn.onTriggerDown.add(() => {
    armed = getTime() - shownAt() > settle
  })
  btn.onTriggerUp.add(() => {
    if (!armed) return
    armed = false
    playTap()
    fn()
  })
}
