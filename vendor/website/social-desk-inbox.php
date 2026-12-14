<?php
defined('ABSPATH') || exit;

add_action('rest_api_init', static function () {
    register_rest_route('social-desk/v1', '/inbox', [
        'methods' => ['GET', 'POST'],
        'permission_callback' => 'rshd_sd_allowed',
        'callback' => 'rshd_sd_inbox',
    ]);
});

function rshd_sd_inbox_entry($post, $category, $can_edit, $can_live, $detail = false) {
    $raw = $post->post_content;
    $plain = !has_blocks($raw) && wp_strip_all_tags($raw) === $raw && !preg_match('/\[[a-zA-Z]/', $raw);
    $entry = [
        'id' => (int) $post->ID,
        'status' => $post->post_status,
        'category_id' => $category,
        'title' => wp_strip_all_tags($post->post_title),
        'modified_utc' => $post->post_modified_gmt,
        'url' => $post->post_status === 'publish' ? get_permalink($post->ID) : null,
        'can_edit' => $can_edit && $plain && ($post->post_status !== 'publish' || $can_live),
        'revision' => hash('sha256', wp_json_encode([$post->ID, $post->post_modified_gmt,
            $post->post_title, $post->post_content, $post->post_status, $category])),
    ];
    if ($detail) {
        $entry['body_editable'] = $plain;
        if ($plain) $entry['body'] = html_entity_decode($raw, ENT_QUOTES | ENT_HTML5, 'UTF-8');
    }
    return $entry;
}

function rshd_sd_inbox(WP_REST_Request $req) {
    $sections = defined('SOCIAL_DESK_SECTIONS') ? SOCIAL_DESK_SECTIONS : [];
    $name = $req->get_param('section');
    if (!is_string($name) || !preg_match('/^[a-z0-9-]{1,64}$/D', $name))
        return rshd_sd_error('section_required');
    $cfg = $sections[$name] ?? null;
    if (!is_array($cfg) || ($cfg['inbox_read'] ?? false) !== true ||
        empty($cfg['category_id']) || !term_exists((int) $cfg['category_id'], 'category'))
        return rshd_sd_error('inbox_not_enabled', 403);
    $category = (int) $cfg['category_id'];
    $edit = ($cfg['inbox_edit'] ?? false) === true;
    $live = ($cfg['direct_publish'] ?? false) === true;
    $method = $req->get_method();
    $id = filter_var($req->get_param('id'), FILTER_VALIDATE_INT, ['options' => ['min_range' => 1]]);
    if ($method === 'GET' && $req->get_param('id') === null) {
        $page = max(1, min(1000, (int) $req->get_param('page')));
        $list = new WP_Query([
            'post_type' => 'post', 'post_status' => ['draft','publish'],
            'category__in' => [$category], 'orderby' => ['modified'=>'DESC','ID'=>'DESC'],
            'posts_per_page' => 20, 'paged' => $page, 'no_found_rows' => true,
            'ignore_sticky_posts' => true, 'suppress_filters' => true,
        ]);
        $items = [];
        foreach ($list->posts as $post) {
            if ($post->post_password !== '' || !in_array($post->post_status, ['draft','publish'], true) ||
                !rshd_sd_in_category($post->ID, $category)) continue;
            $items[] = rshd_sd_inbox_entry($post, $category, $edit, $live);
        }
        return rest_ensure_response(['section'=>$name, 'category_id'=>$category, 'page'=>$page,
            'has_more'=>count($list->posts) === 20 && $page < 1000, 'items'=>$items]);
    }
    if (!$id) return rshd_sd_error('article_id_required');
    $post = get_post($id);
    if (!$post || $post->post_password !== '' || $post->post_type !== 'post' || !in_array($post->post_status, ['draft','publish'], true) ||
        !rshd_sd_in_category($id, $category)) return rshd_sd_error('article_not_available', 404);
    $entry = rshd_sd_inbox_entry($post, $category, $edit, $live, true);
    if ($method === 'GET')
        return rest_ensure_response(['section'=>$name, 'item'=>$entry]);
    if (!$entry['can_edit']) return rshd_sd_error('edit_not_enabled', 403);
    if (strlen($req->get_body()) > 100000) return rshd_sd_error('request_too_large', 413);
    $p = $req->get_json_params();
    if (!is_array($p) || ($p['revision'] ?? '') !== $entry['revision'])
        return rshd_sd_error('article_changed_reload', 409);
    if (array_diff(array_keys($p), ['revision','title','body','apply_live']) ||
        ($post->post_status === 'publish' && ($p['apply_live'] ?? false) !== true))
        return rshd_sd_error('explicit_update_required', 400);
    $updates = ['ID'=>(int) $id];
    if (array_key_exists('title', $p)) {
        if (!is_string($p['title']) || strlen($p['title']) > 440 ||
            !trim(sanitize_text_field($p['title']))) return rshd_sd_error('invalid_title');
        $updates['post_title'] = sanitize_text_field($p['title']);
    }
    if (array_key_exists('body', $p)) {
        if (!$entry['body_editable']) return rshd_sd_error('use_wordpress_for_formatted_body', 409);
        if (!is_string($p['body']) || strlen($p['body']) > 80000 ||
            !trim(sanitize_textarea_field($p['body']))) return rshd_sd_error('invalid_body');
        $updates['post_content'] = esc_html(sanitize_textarea_field($p['body']));
    }
    if (count($updates) === 1) return rshd_sd_error('nothing_to_update');
    // Preserve existing state/author/category. Fetch again before applying the revision.
    clean_post_cache($id);
    $before = get_post($id);
    if (!$before || $before->post_password !== '' || !rshd_sd_in_category($id, $category) ||
        rshd_sd_inbox_entry($before, $category, $edit, $live)['revision'] !== $entry['revision'])
        return rshd_sd_error('article_changed_reload', 409);
    $saved = wp_update_post(wp_slash($updates), true);
    if (is_wp_error($saved) || !$saved) return rshd_sd_error('update_not_confirmed', 502);
    $after = get_post($id);
    if (!$after || $after->post_status !== $post->post_status || !rshd_sd_in_category($id, $category))
        return rshd_sd_error('update_not_confirmed', 502);
    foreach (['post_title','post_content'] as $field)
        if (isset($updates[$field]) && $after->$field !== $updates[$field])
            return rshd_sd_error('update_not_confirmed', 502);
    return rest_ensure_response(['section'=>$name, 'item'=>rshd_sd_inbox_entry($after, $category, $edit, $live, true)]);
}
