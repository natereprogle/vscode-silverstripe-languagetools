<%-- Layout template - demonstrates $Layout, nested scope ($Up, $Top), caching --%>
<!DOCTYPE html>
<html lang="$ContentLocale">
<head>
    <% require themedCSS("screen") %>
    <% require javascript("framework/thirdparty/jquery/jquery.js") %>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <meta name="description" content="$MetaDescription.XML">
    <title>$Title | $SiteConfig.Title</title>
    $MetaTags(false)
</head>
<body class="$BodyClasses">

    <header class="site-header">
        <a href="$BaseHref" class="site-logo">
            <% with $SiteConfig %>
                <% if $Logo %>
                    <img src="$Logo.URL" alt="$Title.XML" width="$Logo.Width" height="$Logo.Height">
                <% else %>
                    <span>$Title.XML</span>
                <% end_if %>
            <% end_with %>
        </a>

        <%-- Primary navigation with active state handling --%>
        <nav class="primary-nav" aria-label="Primary navigation">
            <ul>
                <% loop $Menu(1) %>
                    <li class="<% if $LinkingMode == active %>active<% else_if $LinkingMode == current %>current<% end_if %>">
                        <a href="$Link" class="nav-link">$MenuTitle.XML</a>
                        <% if $Children %>
                            <ul class="sub-nav">
                                <% loop $Children %>
                                    <li class="<% if $LinkingMode == current %>current<% end_if %>">
                                        <a href="$Link">$MenuTitle.XML</a>
                                    </li>
                                <% end_loop %>
                            </ul>
                        <% end_if %>
                    </li>
                <% end_loop %>
            </ul>
        </nav>
    </header>

    <%-- Cached content block - demonstrates <% cached %> syntax --%>
    <% cached $CacheKey, $LastEdited %>
        <aside class="sidebar">
            <h2>Latest News</h2>
            <% loop $LatestNews %>
                <article>
                    <h3><a href="$Link">$Title</a></h3>
                    <p>$Summary</p>
                </article>
            <% end_loop %>
        </aside>
    <% end_cached %>

    <main id="content">
        $Layout
    </main>

    <footer class="site-footer">
        <% with $SiteConfig %>
            <p>
                &copy; $Now.Format("Y") $Title.XML.
                <% if $FooterText %>
                    $FooterText
                <% end_if %>
            </p>
            <% if $FacebookURL or $TwitterURL or $LinkedInURL %>
                <ul class="social-links">
                    <% if $FacebookURL %>
                        <li><a href="$FacebookURL" rel="noopener noreferrer">Facebook</a></li>
                    <% end_if %>
                    <% if $TwitterURL %>
                        <li><a href="$TwitterURL" rel="noopener noreferrer">Twitter / X</a></li>
                    <% end_if %>
                    <% if $LinkedInURL %>
                        <li><a href="$LinkedInURL" rel="noopener noreferrer">LinkedIn</a></li>
                    <% end_if %>
                </ul>
            <% end_if %>
        <% end_with %>
    </footer>

</body>
</html>
