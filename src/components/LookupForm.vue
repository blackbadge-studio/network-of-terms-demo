<template>
  <TheHome active="lookup">
    <!-- minimaal: one large URI field -->
    <form
      v-if="isMinimal"
      id="lookup"
      class="stage__form"
      novalidate
      @submit.prevent="onSubmit"
    >
      <label
        for="uri"
        class="sr-only"
      >{{ t('search.labelUri') }}</label>
      <div class="stage__search">
        <input
          id="uri"
          ref="uriInput"
          v-model="uri"
          type="url"
          class="input"
          name="uri"
          autocomplete="off"
          spellcheck="false"
          inputmode="url"
          :placeholder="t('search.placeholderUri')"
          :aria-invalid="uriError || undefined"
          aria-describedby="uriHelp"
          required
        >
        <button
          class="btn btn--primary stage__submit"
          type="submit"
          :aria-label="t('search.buttonLookup')"
        >
          <MagnifyingGlassIcon class="icon" />
        </button>
      </div>
      <div
        id="uriHelp"
        class="stage__row"
      >
        <span>{{ t('search.helpUri') }}:</span>
        <button
          v-for="example in examples"
          :key="example.uri"
          type="button"
          class="chip"
          @click="uri = example.uri"
        >
          {{ example.label }}
        </button>
      </div>
      <div class="stage__links">
        <router-link :to="{name: 'home'}">
          {{ t('search.tabSearch') }}
        </router-link>
      </div>
    </form>

    <form
      v-else
      id="lookup"
      role="tabpanel"
      aria-labelledby="tab-lookup"
      novalidate
      @submit.prevent="onSubmit"
    >
      <div class="lookup-grid">
        <div class="search-row">
          <div class="field">
            <label
              for="uri"
              class="field__label"
            >{{ t('search.labelUri') }}</label>
            <input
              id="uri"
              ref="uriInput"
              v-model="uri"
              type="url"
              class="input"
              name="uri"
              autocomplete="off"
              spellcheck="false"
              inputmode="url"
              :placeholder="t('search.placeholderUri')"
              :aria-invalid="uriError || undefined"
              aria-describedby="uriHelp"
              required
            >
          </div>
          <button
            class="btn btn--primary btn--lg"
            type="submit"
          >
            <MagnifyingGlassIcon class="icon" />
            {{ t('search.buttonLookup') }}
            <span
              v-if="state.loading"
              class="dots"
              role="status"
              :aria-label="t('search.stateSearching')"
            ><i /><i /><i /></span>
          </button>
        </div>
        <div
          id="uriHelp"
          class="examples"
        >
          <span>{{ t('search.helpUri') }}:</span>
          <button
            v-for="example in examples"
            :key="example.uri"
            type="button"
            class="chip"
            @click="uri = example.uri"
          >
            {{ example.label }}
          </button>
        </div>
      </div>
    </form>
  </TheHome>

  <div class="container">
    <LookupResult
      ref="result"
      :uri="submittedUri"
    />
  </div>
</template>

<script lang="ts" setup>
import {computed, ref} from 'vue';
import {useI18n} from 'vue-i18n';
import {NavigationFailureType, isNavigationFailure, useRoute, useRouter} from 'vue-router';
import {MagnifyingGlassIcon} from '@heroicons/vue/16/solid';
import state from '../store';
import {useTheme} from '../theme';
import LookupResult from './LookupResult.vue';
import TheHome from './TheHome.vue';

const {t, tm} = useI18n();
const router = useRouter();
const route = useRoute();
const {isMinimal} = useTheme();

const submittedUri = (route.query.uri as string) ?? '';
const uri = ref(submittedUri);
const uriInput = ref<HTMLInputElement | null>(null);
const uriError = ref(false);
const result = ref<InstanceType<typeof LookupResult> | null>(null);
const examples = computed(() => tm('search.examplesUri') as {uri: string, label: string}[]);

async function onSubmit() {
  uriError.value = !uri.value.trim();
  if (uriError.value) {
    uriInput.value?.focus();
    return;
  }
  state.loading = true;
  state.searchedAt = Date.now();
  const failure = await router.replace({name: 'lookup', query: {uri: uri.value.trim()}});
  // The same URI again: the address does not change, so no new page ends the wait. The result that stands
  // asks again.
  if (isNavigationFailure(failure, NavigationFailureType.duplicated)) {
    await result.value?.searchAgain();
    state.loading = false;
  }
}
</script>

<style scoped>
.lookup-grid {
  display: grid;
  gap: var(--s-4);
}
</style>
