import { mount } from '@vue/test-utils';
import { createMemoryHistory, createRouter } from 'vue-router';
import { describe, expect, it } from 'vitest';
import DocumentList from './DocumentList.vue';
import type { Job } from './model';

const job: Job = {
  id: 'document-1', status: 'done', stage: 'done', progress: 100, retained_blocks: 0, issues: 0,
  original_name: 'Annual report.docx', format: 'docx', from_lang: 'hu', to_lang: 'ro',
  error_message: null, created_at: new Date().toISOString(), expires_at: new Date().toISOString(),
  size: 100, corrections: 0, updating: false, completed_at: new Date().toISOString(),
};
const render = (jobs: Job[] | null, selected: string | null = null) => mount(DocumentList, {
  props: { jobs, selected },
  global: { plugins: [createRouter({ history: createMemoryHistory(), routes: [{ path: '/:pathMatch(.*)*', component: { template: '<div />' } }] })] },
});

describe('document list', () => {
  it('distinguishes loading from having no documents', () => {
    const loading = render(null);
    expect(loading.find('[aria-busy="true"]').exists()).toBe(true);
    expect(loading.text()).not.toContain('No documents yet');
    expect(render([]).text()).toContain('No documents yet');
  });
  it('renders selected documents as working links without recursive layout rendering', () => {
    const wrapper = render([job], job.id);
    expect(wrapper.findAll('li')).toHaveLength(1);
    expect(wrapper.get('a').attributes('href')).toBe('/documents/document-1');
    expect(wrapper.get('a').attributes('aria-current')).toBe('page');
    expect(wrapper.text()).toContain('Annual report');
    expect(wrapper.text()).toContain('Hungarian → Romanian');
    expect(wrapper.text()).toContain('Ready');
  });
  it('shows actionable status for a failed document', () => {
    expect(render([{ ...job, status: 'quota_exhausted' }]).text()).toContain('Out of budget');
  });
});
