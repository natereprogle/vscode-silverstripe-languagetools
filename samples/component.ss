<%-- Component template - demonstrates $Up, $Top, complex conditions, require --%>

<%-- Loop with Up/Top scope access --%>
<section class="team-members">
    <h2>$SectionTitle</h2>

    <% if $Members %>
        <ul class="member-grid">
            <% loop $Members %>
                <li class="member-card<% if $IsFirst %> first<% end_if %><% if $IsLast %> last<% end_if %>">

                    <%-- Access parent scope with $Up --%>
                    <% if $Photo %>
                        <figure class="member-photo">
                            <img
                                src="$Photo.ScaleWidth(300).URL"
                                alt="$Name.XML"
                                width="300"
                                height="$Photo.ScaleWidth(300).Height"
                            >
                        </figure>
                    <% end_if %>

                    <div class="member-info">
                        <h3>$Name.XML</h3>

                        <% if $Role %>
                            <p class="member-role">$Role.XML</p>
                        <% end_if %>

                        <%-- Chained method calls --%>
                        <% if $Bio %>
                            <p class="member-bio">$Bio.LimitWordCount(30).RAW</p>
                        <% end_if %>

                        <%-- Complex boolean condition --%>
                        <% if $Email or $Phone or $LinkedIn %>
                            <ul class="contact-links">
                                <% if $Email %>
                                    <li><a href="mailto:$Email">$Email.XML</a></li>
                                <% end_if %>
                                <% if $Phone %>
                                    <li><a href="tel:$Phone">$Phone.XML</a></li>
                                <% end_if %>
                                <% if $LinkedIn %>
                                    <li>
                                        <a href="$LinkedIn" rel="noopener noreferrer">
                                            LinkedIn profile
                                        </a>
                                    </li>
                                <% end_if %>
                            </ul>
                        <% end_if %>

                        <%-- Access root scope with $Top --%>
                        <% if $Top.CurrentMember %>
                            <a href="$Up.EditLink($ID)" class="edit-link">Edit member</a>
                        <% end_if %>
                    </div>

                </li>
            <% end_loop %>
        </ul>
    <% else %>
        <p class="no-members">No team members found.</p>
    <% end_if %>
</section>

<%-- Nested with block demonstrating scope --%>
<% with $FeaturedMember %>
    <div class="featured-member">
        <h2>Featured: $Name.XML</h2>
        <% if $Photo %>
            <img src="$Photo.URL" alt="$Name.XML">
        <% end_if %>
        <% with $Bio %>
            <%-- $Up here refers to the FeaturedMember, not the page --%>
            <blockquote cite="$Up.ProfileLink">
                $Value.XML
            </blockquote>
        <% end_with %>
    </div>
<% end_with %>

<%--
    Example demonstrating:
    - Multiline SS comment
    - Comparison operators: ==, !=, <, <=, >, >=
    - Logical operators: and, or, not
    - String and number literals inside blocks
--%>
<% if $Count > 0 and not $Hidden %>
    <div class="results" data-count="$Count">
        <% if $Count == 1 %>
            <p>Found 1 result.</p>
        <% else_if $Count <= 10 %>
            <p>Found $Count results.</p>
        <% else %>
            <p>Found more than 10 results. Showing first 10.</p>
        <% end_if %>
    </div>
<% end_if %>

<%-- Include with named arguments --%>
<% include Includes/Pagination
    CurrentPage=$CurrentPage,
    TotalPages=$TotalPages,
    BaseURL=$Link
%>
