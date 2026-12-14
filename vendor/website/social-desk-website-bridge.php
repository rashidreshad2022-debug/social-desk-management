<?php
/**
 * Plugin Name: Social Desk Website Content Bridge
 * Description: Section-scoped drafts and new posts for a single configured service user.
 * Version: 1.1.0
 */
defined('ABSPATH') || exit;
require_once __DIR__ . '/social-desk-inbox.php';

add_action('rest_api_init', static function () {
    register_rest_route('social-desk/v1', '/article', [
        'methods' => WP_REST_Server::CREATABLE,
        'permission_callback' => 'rshd_sd_allowed',
        'callback' => 'rshd_sd_article',
    ]);
});
function rshd_sd_allowed() {
    // Explicit application-password authentication, not cookies or another auth plugin.
    global $wp_rest_application_password_status, $wp_rest_application_password_uuid;
    $uuid = defined('SOCIAL_DESK_APP_PASSWORD_UUID') ? SOCIAL_DESK_APP_PASSWORD_UUID : '';
    $id = defined('SOCIAL_DESK_USER_ID') ? (int) SOCIAL_DESK_USER_ID : 0;
    return is_ssl() && is_string($uuid) && $uuid !== '' &&
        $wp_rest_application_password_uuid === $uuid && $id > 0 && get_current_user_id() === $id &&
        $wp_rest_application_password_status instanceof WP_User &&
        (int) $wp_rest_application_password_status->ID === $id &&
        !current_user_can('edit_posts') && !current_user_can('upload_files') &&
        !current_user_can('manage_options') && !current_user_can('edit_pages');
}
function rshd_sd_error($code, $status = 400) {
    return new WP_Error($code, 'Social Desk: ' . $code, ['status' => $status]);
}
function rshd_sd_article(WP_REST_Request $request) {
    if (strlen($request->get_body()) > 5800000) return rshd_sd_error('request_too_large', 413);
    $a = $request->get_json_params();
    if (!is_array($a)) return rshd_sd_error('invalid_request');
    foreach (['section', 'operation_id', 'title', 'body', 'mode'] as $key) {
        if (!isset($a[$key]) || !is_string($a[$key])) return rshd_sd_error('invalid_request');
    }
    if (!preg_match('/^[a-z0-9-]{1,64}$/D', $a['section']) ||
        !preg_match('/^[a-f0-9-]{36}$/D', $a['operation_id']) ||
        !in_array($a['mode'], ['draft','publish'], true) ||
        strlen($a['title']) > 440 || strlen($a['body']) > 80000 ||
        !trim($a['title']) || !trim($a['body'])) return rshd_sd_error('invalid_fields');
    $sections = defined('SOCIAL_DESK_SECTIONS') ? SOCIAL_DESK_SECTIONS : [];
    $section = $sections[$a['section']] ?? null;
    if (!is_array($section) || empty($section['category_id']) ||
        !term_exists((int) $section['category_id'], 'category')) return rshd_sd_error('section_not_enabled', 403);
    if ($a['mode'] === 'publish' && ($section['direct_publish'] ?? false) !== true)
        return rshd_sd_error('direct_publish_disabled', 403);

    $image = null;
    if (array_key_exists('image', $a)) {
        if (!is_string($a['image']) || !isset($a['alt']) || !is_string($a['alt']) ||
            !trim($a['alt']) || strlen($a['alt']) > 480)
            return rshd_sd_error('image_alt_required');
        $image = base64_decode($a['image'], true);
        $format = $image !== false ? @getimagesizefromstring($image) : false;
        if (!$format || strlen($image) > 4000000 || $format[0] > 3600 || $format[1] > 3600 ||
            !in_array($format['mime'], ['image/png','image/jpeg'], true))
            return rshd_sd_error('invalid_image');
    }

    $lock = 'rshd_sd_' . hash('sha256', $a['operation_id']);
    $fingerprint = hash('sha256', $request->get_body());
    global $wpdb;
    $initial = wp_json_encode(['fingerprint' => $fingerprint]);
    $claimed = $wpdb->query($wpdb->prepare(
        "INSERT IGNORE INTO {$wpdb->options} (option_name, option_value, autoload) VALUES (%s, %s, 'no')", $lock, $initial
    ));
    if ($claimed === false) return rshd_sd_error('operation_not_recorded', 502);
    if ($claimed !== 1) {
        $raw = $wpdb->get_var($wpdb->prepare("SELECT option_value FROM {$wpdb->options} WHERE option_name = %s", $lock));
        $prev = json_decode((string) $raw, true);
        if (!is_array($prev) || ($prev['fingerprint'] ?? '') !== $fingerprint)
            return rshd_sd_error('operation_conflict', 409);
        if (!isset($prev['id'])) return rshd_sd_error('operation_needs_review', 409);
        return rshd_sd_result((int) $prev['id'], $a['mode'], (int) $section['category_id']);
    }

    // Plain-text only: no executable markup, embeds, arbitrary fields, or remote image URLs.
    $title = sanitize_text_field($a['title']);
    $body = sanitize_textarea_field($a['body']);
    if (!$title || !$body) { return rshd_sd_error('invalid_fields'); }
    $id = wp_insert_post(wp_slash([
        'post_type' => 'post', 'post_status' => 'draft', 'post_title' => $title,
        'post_content' => esc_html($body),
        'post_category' => [(int) $section['category_id']],
        'post_author' => get_current_user_id(),
        'comment_status' => 'closed', 'ping_status' => 'closed',
    ]), true);
    if (is_wp_error($id) || !$id) return rshd_sd_error('draft_write_not_confirmed', 502);
    // Subscriber cannot assign terms via the default capability-gated insert path.
    if (is_wp_error(wp_set_post_categories($id, [(int) $section['category_id']], false)) ||
        !rshd_sd_in_category($id, (int) $section['category_id']))
        return rshd_sd_error('category_write_not_confirmed', 502);
    if ($image !== null) {
        require_once ABSPATH . 'wp-admin/includes/image.php';
        require_once ABSPATH . 'wp-admin/includes/file.php';
        // Decode and re-encode through the WordPress image editor; never store the supplied bytes directly.
        $tmp = wp_tempnam('social-desk-image');
        if (!$tmp) return rshd_sd_error('image_processing_failed', 502);
        try {
            if (file_put_contents($tmp, $image) !== strlen($image))
                return rshd_sd_error('image_processing_failed', 502);
            $editor = wp_get_image_editor($tmp);
            if (is_wp_error($editor)) return rshd_sd_error('image_processing_failed', 502);
            $ext = $format['mime'] === 'image/png' ? 'png' : 'jpg';
            $clean = $tmp . '.' . $ext;
            $saved = $editor->save($clean, $format['mime']);
            if (is_wp_error($saved)) return rshd_sd_error('image_processing_failed', 502);
            $bytes = file_get_contents($clean);
            if (!$bytes) return rshd_sd_error('image_processing_failed', 502);
            $upload = wp_upload_bits('social-desk-' . $a['operation_id'] . '.' . $ext, null, $bytes);
            if (!empty($upload['error'])) return rshd_sd_error('image_upload_failed', 502);
            $media = wp_insert_attachment([
                'post_mime_type' => $format['mime'], 'post_title' => $title,
                'post_status' => 'inherit',
            ], $upload['file'], $id, true);
            if (is_wp_error($media) || !$media) return rshd_sd_error('image_attachment_failed', 502);
            update_post_meta($media, '_wp_attachment_image_alt', wp_slash(sanitize_text_field($a['alt'])));
            $metadata = wp_generate_attachment_metadata($media, $upload['file']);
            if (is_array($metadata)) wp_update_attachment_metadata($media, $metadata);
            if (!set_post_thumbnail($id, $media)) return rshd_sd_error('featured_image_not_confirmed', 502);
        } finally {
            if (isset($clean) && is_file($clean)) unlink($clean);
            if (is_file($tmp)) unlink($tmp);
        }
    }
    if ($a['mode'] === 'publish') {
        $published = wp_update_post(['ID' => $id, 'post_status' => 'publish'], true);
        if (is_wp_error($published) || !$published) return rshd_sd_error('publish_not_confirmed', 502);
    }
    $result = rshd_sd_result($id, $a['mode'], (int) $section['category_id']);
    if (!is_wp_error($result))
        $wpdb->update($wpdb->options, ['option_value' => wp_json_encode(['fingerprint' => $fingerprint, 'id' => $id])], ['option_name' => $lock], ['%s'], ['%s']);
    return $result;
}
function rshd_sd_in_category($id, $category) {
    $categories = wp_get_post_categories($id);
    return !is_wp_error($categories) && array_map('intval', $categories) === [$category];
}
function rshd_sd_result($id, $expected, $category) {
    if (get_post_status($id) !== $expected || !rshd_sd_in_category($id, $category))
        return rshd_sd_error('state_not_confirmed', 409);
    $link = $expected === 'publish' ? get_permalink($id) : null;
    if ($expected === 'publish' && !$link) return rshd_sd_error('url_not_confirmed', 502);
    return rest_ensure_response(['id' => $id, 'status' => $expected, 'category_id' => $category, 'media_id' => (int) get_post_thumbnail_id($id), 'url' => $link]);
}
