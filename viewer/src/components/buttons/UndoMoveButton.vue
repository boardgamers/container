<template>
    <g
        :class="['button', pending ? 'disabled' : 'enabled']"
        data-board-control="undo-move"
        role="button"
        aria-label="Undo my move"
        :aria-disabled="pending ? 'true' : 'false'"
        :tabindex="pending ? -1 : 0"
        @click="request"
        @keydown.enter.prevent="request"
        @keydown.space.prevent="request"
    >
        <rect width="80" height="26" fill="gainsboro" stroke="black" rx="2" />
        <svg
            class="undo-icon"
            x="30"
            y="3"
            width="20"
            height="20"
            viewBox="0 0 497.25 497.25"
            aria-hidden="true"
            pointer-events="none"
        >
            <path
                fill="black"
                d="M248.625,89.25 V0 l-127.5,127.5 l127.5,127.5 V140.25 c84.15,0,153,68.85,153,153 c0,84.15-68.85,153-153,153 c-84.15,0-153-68.85-153-153 h-51 c0,112.2,91.8,204,204,204 s204-91.8,204-204 S360.825,89.25,248.625,89.25z"
            />
        </svg>
        <text v-if="secondsLeft !== null" class="undo-countdown" x="53" y="18" font-size="12" aria-hidden="true"
            >{{ secondsLeft }}s</text
        >
        <title>Undo my move</title>
    </g>
</template>
<script lang="ts">
import { Vue, Component, Prop } from 'vue-property-decorator';

/** Asks BGS to take back the player's last saved move. */
@Component
export default class UndoMoveButton extends Vue {
    @Prop({ default: null }) secondsLeft!: number | null;
    @Prop({ default: false }) pending!: boolean;

    request() {
        if (!this.pending) this.$emit('click');
    }
}
</script>
