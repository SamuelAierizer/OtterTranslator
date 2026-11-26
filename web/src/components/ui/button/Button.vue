<script setup lang="ts">
import { Primitive, type PrimitiveProps } from 'reka-ui';
import { computed } from 'vue';
import { cn } from '@/lib/utils';
import { buttonClasses, type ButtonVariants } from './variants';

const props = withDefaults(defineProps<PrimitiveProps & { variant?: ButtonVariants['variant']; size?: ButtonVariants['size'] }>(), { as: 'button' });
const classes = computed(() => cn(buttonClasses({ variant: props.variant, size: props.size })));
</script>

<template>
  <Primitive :as="as" :as-child="asChild" :type="as === 'button' ? 'button' : undefined" :class="classes"><slot /></Primitive>
</template>
